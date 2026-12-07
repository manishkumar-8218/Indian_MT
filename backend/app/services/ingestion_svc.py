import asyncio
from datetime import date, datetime, timedelta, timezone
import shutil
from typing import Any
import polars as pl

from app.adapters.brokers.base import iter_date_chunks
from app.adapters.brokers.registry import BrokerRegistry
from app.adapters.storage.duckdb_query import VaultQueryService
from app.adapters.storage.parquet_vault import ParquetVault
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.core.secrets import SecretVault
from app.ports.broker_port import HistoricalDownloadRequest
from app.services.ws_hub import WebSocketHub


IST = timezone(timedelta(hours=5, minutes=30))
OPTION_UNDERLYINGS: dict[str, tuple[str, str]] = {
    "NIFTY": ("NSE_INDEX|Nifty 50", "NFO"),
    "BANKNIFTY": ("NSE_INDEX|Nifty Bank", "NFO"),
    "FINNIFTY": ("NSE_INDEX|Nifty Fin Service", "NFO"),
    "MIDCPNIFTY": ("NSE_INDEX|NIFTY MID SELECT", "NFO"),
    "SENSEX": ("BSE_INDEX|SENSEX", "BFO"),
    "BANKEX": ("BSE_INDEX|BANKEX", "BFO"),
}
SPOT_UNDERLYINGS = {**OPTION_UNDERLYINGS, "INDIAVIX": ("NSE_INDEX|India VIX", "NFO")}


def _option_daily_from_minutes(frame: pl.DataFrame) -> pl.DataFrame:
    """Build exchange-session daily option candles from Upstox 1-minute bars."""
    if frame.is_empty():
        return frame
    session_day = (
        pl.from_epoch(pl.col("ts_utc_us"), time_unit="us")
        .dt.convert_time_zone("Asia/Kolkata")
        .dt.date()
    )
    daily = (
        frame.with_columns(session_day.alias("_day"))
        .sort("ts_utc_us")
        .group_by(["underlying", "expiry", "strike_paise", "option_type", "_day"], maintain_order=True)
        .agg(
            pl.col("open_paise").first(),
            pl.col("high_paise").max(),
            pl.col("low_paise").min(),
            pl.col("close_paise").last(),
            pl.col("volume").sum(),
            pl.col("oi").last(),
            pl.col("iv_bps").last(),
            pl.col("spot_paise").last(),
            pl.col("source").first(),
        )
        .with_columns(
            pl.lit("1d").alias("timeframe"),
            pl.col("_day")
            .cast(pl.Datetime("us"))
            .dt.replace_time_zone("Asia/Kolkata")
            .dt.offset_by("9h15m")
            .dt.epoch("us")
            .alias("ts_utc_us"),
        )
        .select(frame.columns)
        .sort("ts_utc_us")
    )
    return daily


class IngestionService:
    """Coordinates resumable sequential historical downloads + incremental daily & live intraday Parquet sync."""

    def __init__(
        self,
        *,
        registry: BrokerRegistry,
        secrets: SecretVault,
        state: SQLiteStateStore,
        vault: ParquetVault,
        ws_hub: WebSocketHub,
    ) -> None:
        self.registry = registry
        self.secrets = secrets
        self.state = state
        self.vault = vault
        self.query = VaultQueryService(vault.vault_dir)
        self._upstox_master_cache: tuple[datetime, pl.DataFrame] | None = None
        self.ws_hub = ws_hub
        self._pause_flags: set[str] = set()
        self._tasks: dict[str, asyncio.Task] = {}
        self._live_sync_task: asyncio.Task | None = None
        self._live_sync_cfg: dict[str, Any] = {
            "enabled": False,
            "interval_sec": 60,
            "symbols": [],
            "last_run_at": None,
            "last_summary": None,
        }

    def request_pause(self, job_id: str) -> None:
        self._pause_flags.add(job_id)
        self.state.update_download_progress(job_id, status="PAUSED")

    async def get_upstox_catalog(self, *, dataset: str = "spot", exchange: str = "ALL", search: str = "", offset: int = 0, limit: int = 50) -> dict[str, Any]:
        """Search the current Upstox instrument master; response excludes credentials."""
        adapter = self.registry.get("upstox_v3")
        now = datetime.now(timezone.utc)
        if not self._upstox_master_cache or (now - self._upstox_master_cache[0]).total_seconds() > 1800:
            self._upstox_master_cache = (now, await adapter.fetch_instrument_master())
        exchange, dataset = exchange.upper(), dataset.lower()
        filtered: list[dict[str, Any]] = []
        for row in self._upstox_master_cache[1].to_dicts():
            segment, exch = str(row.get("segment") or "").upper(), str(row.get("exchange") or "").upper()
            itype = str(row.get("instrument_type") or "").upper()
            if exchange != "ALL" and exch != exchange:
                continue
            if dataset == "spot" and not (segment in {"NSE_EQ", "BSE_EQ", "NSE_INDEX", "BSE_INDEX"} and itype in {"EQ", "INDEX"}):
                continue
            if dataset == "futures" and not (segment in {"NSE_FO", "BSE_FO"} and itype == "FUT"):
                continue
            if dataset == "options" and not (segment in {"NSE_FO", "BSE_FO"} and itype in {"CE", "PE"}):
                continue
            symbol = str(row.get("trading_symbol") or row.get("underlying_symbol") or row.get("name") or "")
            underlying = str(row.get("underlying_symbol") or symbol)
            if search and search.upper() not in f"{symbol} {underlying} {row.get('name') or ''}".upper():
                continue
            expiry = row.get("expiry")
            try:
                expiry = datetime.fromtimestamp(float(expiry) / 1000, timezone(timedelta(hours=5, minutes=30))).date().isoformat() if expiry else None
            except (TypeError, ValueError, OSError):
                expiry = str(expiry)[:10] if expiry else None
            filtered.append({
                "symbol": symbol, "underlying_symbol": underlying, "exchange": exch, "segment": segment,
                "asset_class": "INDEX" if itype == "INDEX" else ("EQ" if dataset == "spot" else ("FUT" if itype == "FUT" else "OPT")),
                "instrument_type": itype, "instrument_key": str(row.get("instrument_key") or ""),
                "underlying_key": str(row.get("underlying_key") or row.get("instrument_key") or ""),
                "expiry": expiry, "strike_price": row.get("strike_price"), "lot_size": row.get("lot_size"),
            })
        if dataset in {"futures", "options"}:
            grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
            for item in filtered:
                root_key = item["underlying_key"]
                group_key = (item["underlying_symbol"].upper(), item["exchange"], root_key)
                group = grouped.setdefault(group_key, {"symbol": item["underlying_symbol"], "underlying_symbol": item["underlying_symbol"],
                    "exchange": item["exchange"], "segment": item["segment"], "asset_class": item["asset_class"],
                    "instrument_type": "FUT" if dataset == "futures" else "OPT", "instrument_key": root_key,
                    "underlying_key": root_key, "expiry": None, "strike_price": None, "lot_size": None,
                    "contract_count": 0, "expiries": set()})
                group["contract_count"] += 1
                if item["expiry"]:
                    group["expiries"].add(item["expiry"])
            filtered = []
            for group in grouped.values():
                expiries = sorted(group.pop("expiries"))
                group["expiries"] = expiries
                group["expiry"] = expiries[0] if expiries else None
                filtered.append(group)
        filtered.sort(key=lambda x: (x["underlying_symbol"], x["exchange"]))
        return {"dataset": dataset, "exchange": exchange, "total": len(filtered), "offset": offset, "limit": limit,
                "items": filtered[offset:offset + limit], "as_of": now.isoformat()}

    async def start_upstox_spot_bulk(self, *, profile_id: str, symbols: list[str] | None, instrument_keys: list[str] | None, exchange: str, search: str, from_date: date, to_date: date, daily_update: bool) -> str:
        profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
        if not profile or profile["provider"] != "upstox_v3":
            raise ValueError("Bulk spot download requires the Upstox v3 profile.")
        if not self.secrets.get_credentials(profile_id).get("access_token"):
            raise ValueError("Upstox access token is not configured in the local credential vault.")
        active = next((j for j in self.state.list_download_jobs() if j.get("source") == "upstox_v3" and j["status"] in {"PENDING", "RUNNING"}), None)
        if active:
            raise ValueError(f"Upstox bulk download {active['id']} is already {active['status'].lower()}.")
        if from_date > to_date:
            raise ValueError("The start date must be on or before the end date.")
        spec = {"mode": "UPSTOX_BULK_SPOT", "profile_id": profile_id, "symbols": symbols or [], "instrument_keys": instrument_keys or [], "exchange": exchange.upper(), "search": search,
                "from_date": from_date.isoformat(), "to_date": to_date.isoformat(), "daily_update": daily_update}
        job_id = self.state.create_download_job("upstox_v3", spec, total_chunks=max(len(symbols or []), 1))
        self._tasks[job_id] = asyncio.create_task(self._run_upstox_spot_bulk(job_id, spec))
        return job_id

    async def _run_upstox_spot_bulk(self, job_id: str, spec: dict[str, Any]) -> None:
        try:
            catalog = await self.get_upstox_catalog(dataset="spot", exchange=spec["exchange"], search=spec.get("search", ""), limit=100000)
            wanted = {s.upper() for s in spec["symbols"]}
            keys = set(spec.get("instrument_keys") or [])
            instruments = [x for x in catalog["items"] if (not wanted and not keys) or x["symbol"].upper() in wanted or x["instrument_key"] in keys]
            if not instruments:
                raise ValueError("No listed instruments matched the selection.")
            self.state.set_download_job_total_chunks(job_id, len(instruments) * 2)
            adapter = self.registry.get("upstox_v3")
            creds = self.secrets.get_credentials(spec["profile_id"])
            today = datetime.now(IST).date()
            start_date = date.fromisoformat(spec["from_date"])
            daily_update = bool(spec["daily_update"])
            end_date = today if daily_update else date.fromisoformat(spec.get("to_date", today.isoformat()))
            rows_total = int((self.state.get_download_job(job_id) or {}).get("rows_written", 0))
            done = int((self.state.get_download_job(job_id) or {}).get("completed_chunks", 0))
            failures: list[str] = []
            task_index = 0
            for inst in instruments:
                asset_class = inst["asset_class"]
                for timeframe, earliest in (("1m", date(2022, 1, 1)), ("1d", date(2000, 1, 1))):
                    if task_index < done:
                        task_index += 1
                        continue
                    if job_id in self._pause_flags:
                        self.state.update_download_progress(job_id, status="PAUSED", completed_chunks=done, rows_written=rows_total)
                        return
                    from_day = max(start_date, earliest)
                    if daily_update:
                        cover = self.query.get_symbol_coverage(inst["symbol"]).get("timeframes", {}).get(timeframe)
                        if cover and cover.get("max_ts_utc_us"):
                            last_day = datetime.fromtimestamp(cover["max_ts_utc_us"] / 1e6, IST).date()
                            from_day = max(earliest, last_day - timedelta(days=2))
                    try:
                        req = HistoricalDownloadRequest(asset_class=asset_class, symbol=inst["symbol"], exchange=inst["exchange"],
                            interval=timeframe, from_date=from_day, to_date=end_date, instrument_key=inst["instrument_key"])
                        frame = await adapter.fetch_historical_underlying(req, creds)
                        self.vault.write_underlying_batch(frame)
                        rows_total += frame.height
                        if timeframe == "1m" and daily_update and end_date >= today:
                            live = await adapter.fetch_intraday_underlying(req, creds)
                            self.vault.write_underlying_batch(live)
                            rows_total += live.height
                    except Exception as exc:
                        failures.append(f"{inst['symbol']} {timeframe}: {str(exc)[:160]}")
                        status_code = getattr(getattr(exc, "response", None), "status_code", None)
                        if status_code in (401, 403):
                            raise RuntimeError("Upstox rejected history access; renew its local token and resume this job.") from exc
                    done += 1
                    task_index += 1
                    self.state.update_download_progress(job_id, status="RUNNING", completed_chunks=done, rows_written=rows_total,
                        checkpoint={"phase": "downloading spot", "last": f"{inst['symbol']} {timeframe}", "selected": len(instruments), "failures": len(failures)})
                    if done % 10 == 0:
                        await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})
            self.state.update_download_progress(job_id, status="DONE_WITH_ERRORS" if failures else "DONE", completed_chunks=done,
                rows_written=rows_total, checkpoint={"phase": "complete", "selected": len(instruments), "failures": failures[:10]})
        except asyncio.CancelledError:
            self.state.update_download_progress(job_id, status="PAUSED")
            raise
        except Exception as exc:
            self.state.update_download_progress(job_id, status="FAILED", error_text=str(exc)[:1000])

    async def start_upstox_futures(self, *, profile_id: str, roots: dict[str, dict[str, str]], from_date: date, to_date: date, daily_update: bool, search: str = "", exchange: str = "ALL") -> str:
        if not roots:
            raise ValueError("Select at least one NSE/BSE index or listed F&O stock.")
        profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
        if not profile or profile["provider"] != "upstox_v3":
            raise ValueError("Futures history requires the Upstox v3 profile.")
        active = next((j for j in self.state.list_download_jobs() if j.get("source") == "upstox_v3" and j["status"] in {"PENDING", "RUNNING"}), None)
        if active:
            raise ValueError(f"Upstox bulk download {active['id']} is already {active['status'].lower()}.")
        if from_date > to_date:
            raise ValueError("The start date must be on or before the end date.")
        spec = {"mode": "UPSTOX_BULK_FUTURES", "profile_id": profile_id, "roots": roots, "search": search, "exchange": exchange.upper(), "from_date": from_date.isoformat(), "to_date": to_date.isoformat(), "daily_update": daily_update}
        job_id = self.state.create_download_job("upstox_v3", spec, total_chunks=1)
        self._tasks[job_id] = asyncio.create_task(self._run_upstox_futures(job_id, spec))
        return job_id

    async def _run_upstox_futures(self, job_id: str, spec: dict[str, Any]) -> None:
        try:
            adapter = self.registry.get("upstox_v3")
            creds = self.secrets.get_credentials(spec["profile_id"])
            today = datetime.now(IST).date()
            from_date = date.fromisoformat(spec["from_date"])
            to_date = today if spec.get("daily_update") else date.fromisoformat(spec.get("to_date", today.isoformat()))
            active_expiry_limit = date.max if spec.get("daily_update") else to_date
            current_job = self.state.get_download_job(job_id) or {}
            done = int(current_job.get("completed_chunks", 0))
            rows_total = int(current_job.get("rows_written", 0))
            queue: list[tuple[str, date, dict[str, Any], bool, date, date]] = []
            master = (await self.get_upstox_catalog(dataset="futures", exchange=spec.get("exchange", "ALL"), search=spec.get("search", ""), limit=100000))["items"]
            active_by_symbol: dict[str, list[dict[str, Any]]] = {}
            for row in master:
                alias = row["underlying_symbol"].upper() if row["exchange"] == "NSE" else f"{row['underlying_symbol'].upper()}.BSE"
                active_by_symbol.setdefault(alias, []).append(row)
            for symbol, root in spec["roots"].items():
                expiry_dates = await adapter.fetch_expired_expiries(root["instrument_key"], creds)
                for expiry_s in expiry_dates:
                    expiry = date.fromisoformat(expiry_s)
                    if expiry < from_date or expiry > to_date or expiry >= today:
                        continue
                    if spec.get("daily_update") and self.state.option_contract_sync_status("FUT:" + symbol, expiry_s, "__EXPIRY__", "meta") == "DONE":
                        continue
                    contracts = await adapter.fetch_expired_future_contracts(root["instrument_key"], expiry, creds)
                    if not contracts:
                        self.state.set_option_contract_sync_status("FUT:" + symbol, expiry_s, "__EXPIRY__", "meta", "EMPTY")
                        continue
                    self.state.set_option_contract_sync_status("FUT:" + symbol, expiry_s, "__EXPIRY__", "meta", "DISCOVERED", len(contracts))
                    for c in contracts:
                        key = str(c.get("instrument_key") or "")
                        if not key or self.state.option_contract_sync_status("FUT:" + symbol, expiry_s, key, "1m") == "DONE":
                            continue
                        queue.append((symbol, expiry, c, True, max(from_date, expiry - timedelta(days=90)), expiry))
                for c in active_by_symbol.get(symbol.upper(), []):
                    expiry = date.fromisoformat(c["expiry"]) if c.get("expiry") else None
                    key = c.get("instrument_key")
                    if not expiry or not key or expiry < today or expiry > active_expiry_limit:
                        continue
                    queue.append((symbol, expiry, c, False, max(from_date, expiry - timedelta(days=90), today - timedelta(days=90)), min(today, expiry)))
            self.state.set_download_job_total_chunks(job_id, done + len(queue))
            failures: list[str] = []
            for symbol, expiry, c, expired, start, end in queue:
                if job_id in self._pause_flags:
                    self.state.update_download_progress(job_id, status="PAUSED", completed_chunks=done, rows_written=rows_total)
                    return
                key = str(c["instrument_key"])
                req = HistoricalDownloadRequest(asset_class="FUT", symbol=symbol, exchange="BFO" if spec["roots"][symbol]["exchange"] == "BSE" else "NFO",
                    interval="1m", from_date=start, to_date=end, instrument_key=key, expiry=expiry)
                try:
                    frame = await adapter.fetch_historical_future(req, creds, expired=expired)
                    self.vault.write_futures_batch(frame)
                    rows_total += frame.height
                    self.state.set_option_contract_sync_status("FUT:" + symbol, expiry.isoformat(), key, "1m", "DONE", frame.height)
                    if not frame.is_empty():
                        # Daily bars are derived locally, so they cost no additional API call.
                        daily = (frame.with_columns(pl.from_epoch(pl.col("ts_utc_us"), time_unit="us").dt.convert_time_zone("Asia/Kolkata").dt.date().alias("_day"))
                            .sort("ts_utc_us").group_by(["underlying", "expiry", "instrument_key", "_day"], maintain_order=True)
                            .agg(pl.col("open_paise").first(), pl.col("high_paise").max(), pl.col("low_paise").min(), pl.col("close_paise").last(), pl.col("volume").sum(), pl.col("oi").last(), pl.col("source").first())
                            .with_columns(pl.lit("1d").alias("timeframe"), pl.col("_day").cast(pl.Datetime("us")).dt.replace_time_zone("Asia/Kolkata").dt.offset_by("9h15m").dt.epoch("us").alias("ts_utc_us")).drop("_day"))
                        self.vault.write_futures_batch(daily)
                        rows_total += daily.height
                    self.state.set_option_contract_sync_status("FUT:" + symbol, expiry.isoformat(), key, "1d", "DONE", frame.height)
                except Exception as exc:
                    failures.append(f"{symbol} {expiry}: {str(exc)[:140]}")
                    self.state.set_option_contract_sync_status("FUT:" + symbol, expiry.isoformat(), key, "1m", "FAILED", 0, str(exc)[:500])
                    code = getattr(getattr(exc, "response", None), "status_code", None)
                    if code in (401, 403):
                        raise RuntimeError("Upstox rejected futures history; renew its local token and resume.") from exc
                done += 1
                self.state.update_download_progress(job_id, status="RUNNING", completed_chunks=done, rows_written=rows_total,
                    checkpoint={"phase": "downloading futures", "last": f"{symbol} {expiry}", "queued": len(queue), "failures": len(failures)})
            self.state.update_download_progress(job_id, status="DONE_WITH_ERRORS" if failures else "DONE", completed_chunks=done,
                rows_written=rows_total, checkpoint={"phase": "complete", "queued": len(queue), "failures": failures[:10]})
        except asyncio.CancelledError:
            self.state.update_download_progress(job_id, status="PAUSED")
            raise
        except Exception as exc:
            self.state.update_download_progress(job_id, status="FAILED", error_text=str(exc)[:1000])

    async def start_broker_download(self, profile_id: str, req: HistoricalDownloadRequest) -> str:
        profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
        if not profile:
            raise KeyError(f"Broker profile '{profile_id}' not found")
        provider = profile["provider"]
        chunk_days = 29 if req.interval in ("1m", "3m", "5m", "15m") else 90
        chunks = iter_date_chunks(req.from_date, req.to_date, chunk_days)
        spec = {
            "profile_id": profile_id,
            "provider": provider,
            "asset_class": req.asset_class,
            "symbol": req.symbol,
            "exchange": req.exchange,
            "interval": req.interval,
            "from_date": req.from_date.isoformat(),
            "to_date": req.to_date.isoformat(),
            "instrument_key": req.instrument_key,
            "expiry": req.expiry.isoformat() if req.expiry else None,
            "strike_paise": req.strike_paise,
            "option_type": req.option_type,
            "rolling_strike": req.rolling_strike,
        }
        job_id = self.state.create_download_job(provider, spec, total_chunks=len(chunks))
        self._tasks[job_id] = asyncio.create_task(self._run_job(job_id, spec, chunks))
        return job_id

    async def resume_job(self, job_id: str) -> None:
        job = self.state.get_download_job(job_id)
        if not job:
            raise KeyError(f"Download job '{job_id}' not found")
        if job.get("source") == "upstox_v3":
            another = next((j for j in self.state.list_download_jobs() if j["id"] != job_id and j.get("source") == "upstox_v3" and j["status"] in {"PENDING", "RUNNING"}), None)
            if another:
                raise ValueError(f"Upstox job {another['id']} is already {another['status'].lower()}; finish or pause it before resuming this job.")
        self._pause_flags.discard(job_id)
        spec = job["spec"]
        if spec.get("mode") == "UPSTOX_OPTION_HISTORY":
            self.state.update_download_progress(job_id, status="RUNNING", error_text="")
            self._tasks[job_id] = asyncio.create_task(self._run_upstox_option_history(job_id, spec))
            return
        if spec.get("mode") == "UPSTOX_BULK_SPOT":
            self.state.update_download_progress(job_id, status="RUNNING", error_text="")
            self._tasks[job_id] = asyncio.create_task(self._run_upstox_spot_bulk(job_id, spec))
            return
        if spec.get("mode") == "UPSTOX_BULK_FUTURES":
            self.state.update_download_progress(job_id, status="RUNNING", error_text="")
            self._tasks[job_id] = asyncio.create_task(self._run_upstox_futures(job_id, spec))
            return
        chunk_days = 29 if spec["interval"] in ("1m", "3m", "5m", "15m") else 90
        chunks = iter_date_chunks(
            date.fromisoformat(spec["from_date"]),
            date.fromisoformat(spec["to_date"]),
            chunk_days,
        )
        start_idx = int(job["checkpoint"].get("next_idx", job["completed_chunks"]))
        self._tasks[job_id] = asyncio.create_task(self._run_job(job_id, spec, chunks, start_idx=start_idx))

    async def start_upstox_option_history(
        self, *, profile_id: str, underlyings: list[str] | None = None,
        from_date: date = date(2020, 1, 1), to_date: date | None = None,
        expiry_type: str = "ALL", daily_update: bool = False,
        roots: dict[str, dict[str, str]] | None = None,
    ) -> str:
        profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
        if not profile or profile["provider"] != "upstox_v3":
            raise ValueError("Historical options import requires the Upstox v3 profile.")
        credentials = self.secrets.get_credentials(profile_id)
        if not credentials.get("access_token"):
            raise ValueError("Upstox access token is not configured in the local credential vault.")
        symbols = [s.upper() for s in (underlyings or list(OPTION_UNDERLYINGS))]
        if not symbols:
            raise ValueError("Select at least one option underlying.")
        to_date = to_date or date.today()
        expiry_type = expiry_type.upper()
        if from_date > to_date:
            raise ValueError("The start date must be on or before the end date.")
        if expiry_type not in {"ALL", "WEEKLY", "MONTHLY"}:
            raise ValueError("Expiry type must be ALL, WEEKLY, or MONTHLY.")
        root_map = roots or {
            s: {"instrument_key": OPTION_UNDERLYINGS[s][0], "exchange": "BSE" if OPTION_UNDERLYINGS[s][1] == "BFO" else "NSE", "asset_class": "INDEX"}
            for s in symbols if s in OPTION_UNDERLYINGS
        }
        invalid = [s for s in symbols if s not in root_map]
        if invalid:
            raise ValueError(f"Unsupported Upstox option underlyings: {', '.join(invalid)}")
        active_job = next(
            (job for job in self.state.list_download_jobs() if job.get("source") == "upstox_v3" and job["status"] in {"PENDING", "RUNNING"}),
            None,
        )
        if active_job:
            raise ValueError(f"Upstox option import {active_job['id']} is {active_job['status'].lower()}; resume or let it finish first.")
        spec = {
            "mode": "UPSTOX_OPTION_HISTORY", "profile_id": profile_id,
            "underlyings": symbols, "from_date": from_date.isoformat(),
            "to_date": to_date.isoformat(), "expiry_type": expiry_type,
            "daily_update": daily_update, "roots": root_map,
        }
        job_id = self.state.create_download_job("upstox_v3", spec, total_chunks=1)
        self._tasks[job_id] = asyncio.create_task(self._run_upstox_option_history(job_id, spec))
        return job_id

    async def _run_upstox_option_history(self, job_id: str, spec: dict[str, Any]) -> None:
        adapter = self.registry.get("upstox_v3")
        creds = self.secrets.get_credentials(spec["profile_id"])
        start_date = date.fromisoformat(spec["from_date"])
        today = datetime.now(IST).date()
        daily_update = bool(spec.get("daily_update"))
        end_date = today if daily_update else date.fromisoformat(spec.get("to_date", today.isoformat()))
        active_expiry_limit = date.max if daily_update else end_date
        expiry_type = str(spec.get("expiry_type", "ALL")).upper()
        roots = spec.get("roots") or {
            s: {"instrument_key": OPTION_UNDERLYINGS[s][0], "exchange": "BSE" if OPTION_UNDERLYINGS[s][1] == "BFO" else "NSE", "asset_class": "INDEX"}
            for s in spec["underlyings"] if s in OPTION_UNDERLYINGS
        }
        current_job = self.state.get_download_job(job_id) or {}
        previous_checkpoint = current_job.get("checkpoint") or {}
        total_rows = int(current_job.get("rows_written", 0))
        done = int(current_job.get("completed_chunks", 0))
        failures: list[str] = []
        retry_expiries: set[tuple[str, str]] = set()
        try:
            self.state.update_download_progress(job_id, status="RUNNING", checkpoint={"phase": "discovering expiries"})
            # Restore spot candles for each selected underlying so the option
            # chain, chart and spot-based replay work after a full vault reset.
            spot_summary: dict[str, dict[str, int]] = dict(previous_checkpoint.get("spot") or {})
            spot_symbols = list(dict.fromkeys([*spec["underlyings"], "INDIAVIX"])) if all(r.get("asset_class") == "INDEX" for r in roots.values()) else []
            for symbol in spot_symbols:
                if symbol in spot_summary:
                    continue
                if job_id in self._pause_flags:
                    self.state.update_download_progress(job_id, status="PAUSED", completed_chunks=done, rows_written=total_rows)
                    return
                instrument_key, _ = SPOT_UNDERLYINGS[symbol]
                exchange = "BSE" if symbol in {"SENSEX", "BANKEX"} else "NSE"
                spot_rows = 0
                for timeframe, full_start in (("1m", date(2022, 1, 1)), ("1d", date(2000, 1, 1))):
                    from_day = max(start_date, full_start)
                    if daily_update:
                        cover = self.query.get_symbol_coverage(symbol).get("timeframes", {}).get(timeframe)
                        if cover and cover.get("max_ts_utc_us"):
                            last_date = datetime.fromtimestamp(cover["max_ts_utc_us"] / 1e6, IST).date()
                            from_day = max(full_start, last_date - timedelta(days=2))
                    if from_day > end_date:
                        continue
                    req = HistoricalDownloadRequest(
                        asset_class="INDEX", symbol=symbol, exchange=exchange,
                        interval=timeframe, from_date=from_day, to_date=end_date,
                        instrument_key=instrument_key,
                    )
                    spot_frame = await adapter.fetch_historical_underlying(req, creds)
                    if not spot_frame.is_empty():
                        self.vault.write_underlying_batch(spot_frame)
                        spot_rows += spot_frame.height
                        total_rows += spot_frame.height
                    if timeframe == "1m" and daily_update and end_date >= today:
                        live_frame = await adapter.fetch_intraday_underlying(req, creds)
                        if not live_frame.is_empty():
                            self.vault.write_underlying_batch(live_frame)
                            spot_rows += live_frame.height
                            total_rows += live_frame.height
                spot_summary[symbol] = {"rows": spot_rows}
                self.state.update_download_progress(
                    job_id, status="RUNNING", rows_written=total_rows,
                    checkpoint={"phase": "downloading spot candles", "spot": spot_summary},
                )
            tasks: list[tuple[str, date, dict[str, Any], str, bool, date, date]] = []
            discovered: dict[str, dict[str, int]] = {}
            expiry_meta_key = f"__EXPIRY__:{expiry_type}"
            expiry_markers: list[tuple[str, str, str]] = []

            for symbol in spec["underlyings"]:
                if job_id in self._pause_flags:
                    self.state.update_download_progress(job_id, status="PAUSED", completed_chunks=done, rows_written=total_rows)
                    return
                root = roots[symbol]
                instrument_key = root["instrument_key"]
                exchange = "BFO" if root["exchange"] == "BSE" else "NFO"
                expiries = await adapter.fetch_expired_expiries(instrument_key, creds)
                counts = {"weekly": 0, "monthly": 0, "contracts": 0}
                for expiry_s in sorted(set(expiries)):
                    expiry = date.fromisoformat(expiry_s)
                    if expiry < start_date or expiry > end_date or expiry >= today:
                        continue
                    if daily_update and self.state.option_contract_sync_status(symbol, expiry_s, expiry_meta_key, "meta") == "DONE":
                        continue
                    contracts = await adapter.fetch_expired_option_contracts(instrument_key, expiry, creds)
                    if not contracts:
                        self.state.set_option_contract_sync_status(symbol, expiry_s, expiry_meta_key, "meta", "EMPTY")
                        continue
                    self.state.set_option_contract_sync_status(symbol, expiry_s, expiry_meta_key, "meta", "DISCOVERED", len(contracts))
                    expiry_markers.append((symbol, expiry_s, expiry_meta_key))
                    for contract in contracts:
                        contract_key = str(contract.get("instrument_key") or "")
                        if not contract_key:
                            continue
                        weekly = bool(contract.get("weekly", True))
                        if expiry_type == "WEEKLY" and not weekly or expiry_type == "MONTHLY" and weekly:
                            continue
                        counts["weekly" if weekly else "monthly"] += 1
                        counts["contracts"] += 1
                        window_days = 13 if weekly else 29
                        from_day = max(start_date, expiry - timedelta(days=window_days))
                        for tf in ("1m",):
                            status = self.state.option_contract_sync_status(symbol, expiry_s, contract_key, tf)
                            if status == "DONE":
                                continue
                            tasks.append((symbol, expiry, contract, tf, False, from_day, expiry))
                discovered[symbol] = counts

            # Current contracts are not yet present in the expired-instrument feed.
            # Refresh only the nearest active expiry, then the expired endpoint will
            # take over after that contract expires.
            active_tasks: list[tuple[str, date, dict[str, Any], str, bool, date, date]] = []
            for symbol in spec["underlyings"]:
                instrument_key = roots[symbol]["instrument_key"]
                active_contracts = await adapter.fetch_active_option_contracts(instrument_key, creds)
                future_dates = sorted({date.fromisoformat(str(c["expiry"])) for c in active_contracts if c.get("expiry") and today <= date.fromisoformat(str(c["expiry"])) <= active_expiry_limit})
                if not future_dates:
                    continue
                active_expiry = future_dates[0]
                for contract in active_contracts:
                    if str(contract.get("expiry")) != active_expiry.isoformat():
                        continue
                    weekly = bool(contract.get("weekly", True))
                    if expiry_type == "WEEKLY" and not weekly or expiry_type == "MONTHLY" and weekly:
                        continue
                    key = str(contract.get("instrument_key") or "")
                    if not key:
                        continue
                    from_day = max(start_date, active_expiry - timedelta(days=13 if bool(contract.get("weekly", True)) else 29), today - timedelta(days=30))
                    to_day = min(today, active_expiry)
                    if from_day > to_day:
                        continue
                    for tf in ("1m",):
                        active_tasks.append((symbol, active_expiry, contract, tf, True, from_day, to_day))

            all_tasks = tasks + active_tasks
            self.state.update_download_progress(
                job_id, status="RUNNING", completed_chunks=done, rows_written=total_rows,
                checkpoint={"phase": "downloading contracts", "spot": spot_summary, "discovered": discovered, "queued": len(all_tasks), "daily_from_1m": True},
            )
            self.state.update_download_progress(job_id, status="RUNNING", completed_chunks=done)
            # total_chunks is initialized at job creation and adjusted after discovery.
            self.state.set_download_job_total_chunks(job_id, done + len(all_tasks))

            for symbol, expiry, contract, timeframe, is_active, from_day, to_day in all_tasks:
                if job_id in self._pause_flags:
                    self.state.update_download_progress(
                        job_id, status="PAUSED", completed_chunks=done, rows_written=total_rows,
                        checkpoint={"phase": "downloading contracts", "spot": spot_summary, "discovered": discovered},
                    )
                    return
                key = str(contract["instrument_key"])
                option_type = str(contract.get("instrument_type") or "CE").upper()
                strike_paise = round(float(contract.get("strike_price") or 0) * 100)
                req = HistoricalDownloadRequest(
                    asset_class="OPT", symbol=symbol, exchange=("BFO" if roots[symbol]["exchange"] == "BSE" else "NFO"),
                    interval=timeframe, from_date=from_day, to_date=to_day,
                    instrument_key=key, expiry=expiry, strike_paise=strike_paise, option_type=option_type,
                )
                try:
                    frame = (
                        await adapter.fetch_active_historical_options(req, creds)
                        if is_active else await adapter.fetch_historical_options(req, creds)
                    )
                    self.vault.write_options_batch(frame)
                    count = frame.height
                    total_rows += count
                    daily_frame = _option_daily_from_minutes(frame)
                    self.vault.write_options_batch(daily_frame)
                    daily_count = daily_frame.height
                    total_rows += daily_count
                    self.state.set_option_contract_sync_status(
                        symbol, expiry.isoformat(), key, "1m", "DONE", count,
                    )
                    self.state.set_option_contract_sync_status(
                        symbol, expiry.isoformat(), key, "1d", "DONE", daily_count,
                    )
                except Exception as exc:
                    self.state.set_option_contract_sync_status(
                        symbol, expiry.isoformat(), key, "1m", "FAILED", 0, str(exc)[:500],
                    )
                    self.state.set_option_contract_sync_status(
                        symbol, expiry.isoformat(), key, "1d", "FAILED", 0, str(exc)[:500],
                    )
                    status_code = getattr(getattr(exc, "response", None), "status_code", None)
                    if status_code in (401, 403):
                        raise RuntimeError(
                            "Upstox rejected the data request (token expired or Plus access unavailable). "
                            "Update the Upstox credential and resume this job."
                        ) from exc
                    failures.append(f"{symbol} {expiry} {key} {timeframe}: {str(exc)[:180]}")
                    if not is_active:
                        retry_expiries.add((symbol, expiry.isoformat()))
                done += 1
                self.state.update_download_progress(
                    job_id, status="RUNNING", completed_chunks=done, rows_written=total_rows,
                    checkpoint={"phase": "downloading contracts", "spot": spot_summary, "discovered": discovered, "last": f"{symbol} {expiry} {strike_paise/100:g}{option_type} 1m + derived 1d"},
                )
                if done % 10 == 0:
                    await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})

            for symbol, expiry_s, meta_key in expiry_markers:
                marker_status = "RETRY" if (symbol, expiry_s) in retry_expiries else "DONE"
                self.state.set_option_contract_sync_status(symbol, expiry_s, meta_key, "meta", marker_status)
            summary = {"spot": spot_summary, "discovered": discovered, "active_contracts": len(active_tasks), "failures": len(failures), "daily_from_1m": True}
            self.state.update_download_progress(
                job_id, status="DONE_WITH_ERRORS" if failures else "DONE", completed_chunks=done, rows_written=total_rows,
                checkpoint={"phase": "complete", **summary, "error_samples": failures[:10]},
            )
            await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})
        except asyncio.CancelledError:
            self.state.update_download_progress(job_id, status="PAUSED", completed_chunks=done, rows_written=total_rows)
            raise
        except Exception as exc:
            self.state.update_download_progress(job_id, status="FAILED", rows_written=total_rows, error_text=str(exc)[:1000])
            await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})

    async def reset_historical_vault(self) -> dict[str, Any]:
        """Delete all local historical candle Parquet, preserving credentials and app data."""
        active_tasks = [task for task in self._tasks.values() if not task.done()]
        for task in active_tasks:
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
        self._tasks.clear()
        self._pause_flags.clear()
        await self.stop_live_sync()

        root = self.vault.vault_dir.resolve()
        removed_files = 0
        removed_bytes = 0
        for target in (self.vault.underlying_dir, self.vault.options_dir, self.vault.futures_dir):
            resolved = target.resolve()
            if resolved.parent != root or resolved.name not in {"bars_underlying", "bars_options", "bars_futures"}:
                raise RuntimeError("Vault reset target failed its safety check.")
            if target.exists():
                for file in target.rglob("*"):
                    if file.is_file():
                        removed_files += 1
                        removed_bytes += file.stat().st_size
                shutil.rmtree(target)
            target.mkdir(parents=True, exist_ok=True)
        self.state.clear_historical_download_state()
        self.query._coverage_cache = None
        checkpoint = root.parent / "state" / "seed_checkpoints.json"
        if checkpoint.exists() and checkpoint.resolve().parent == (root.parent / "state").resolve():
            checkpoint.unlink()
        return {"deleted_files": removed_files, "deleted_bytes": removed_bytes, "vault_dir": str(root)}

    async def _run_job(
        self,
        job_id: str,
        spec: dict[str, Any],
        chunks: list[tuple[date, date]],
        start_idx: int = 0,
    ) -> None:
        adapter = self.registry.get(spec["provider"])
        creds = self.secrets.get_credentials(spec["profile_id"])
        self.state.update_download_progress(job_id, status="RUNNING")
        rows_total = int((self.state.get_download_job(job_id) or {}).get("rows_written", 0))

        try:
            for idx in range(start_idx, len(chunks)):
                if job_id in self._pause_flags:
                    self.state.update_download_progress(
                        job_id, status="PAUSED", completed_chunks=idx, rows_written=rows_total, checkpoint={"next_idx": idx}
                    )
                    await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})
                    return

                c_start, c_end = chunks[idx]
                req = HistoricalDownloadRequest(
                    asset_class=spec["asset_class"],
                    symbol=spec["symbol"],
                    exchange=spec["exchange"],
                    interval=spec["interval"],
                    from_date=c_start,
                    to_date=c_end,
                    instrument_key=spec.get("instrument_key"),
                    expiry=date.fromisoformat(spec["expiry"]) if spec.get("expiry") else None,
                    strike_paise=spec.get("strike_paise"),
                    option_type=spec.get("option_type"),
                    rolling_strike=spec.get("rolling_strike"),
                )
                if req.asset_class == "OPT":
                    df = await adapter.fetch_historical_options(req, creds)
                    self.vault.write_options_batch(df)
                else:
                    df = await adapter.fetch_historical_underlying(req, creds)
                    self.vault.write_underlying_batch(df)

                rows_total += df.height
                self.state.update_download_progress(
                    job_id,
                    status="RUNNING",
                    completed_chunks=idx + 1,
                    rows_written=rows_total,
                    checkpoint={"next_idx": idx + 1},
                )
                await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})

            self.state.update_download_progress(job_id, status="DONE", completed_chunks=len(chunks), rows_written=rows_total)
            await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})
        except Exception as exc:
            self.state.update_download_progress(job_id, status="FAILED", error_text=str(exc))
            await self.ws_hub.broadcast("download_progress", self.state.get_download_job(job_id) or {})

    async def sync_symbol_incremental(
        self,
        *,
        profile_id: str,
        symbol: str,
        asset_class: str = "EQ",
        exchange: str = "NSE",
        include_daily: bool = True,
        include_intraday_1m: bool = True,
        include_live_today: bool = True,
        lookback_days_new: int = 120,
    ) -> dict[str, Any]:
        """Incrementally update ZSTD Parquet Vault from latest stored bar up to today's live intraday bars."""
        profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
        if not profile:
            raise KeyError(f"Broker profile '{profile_id}' not found")
        adapter = self.registry.get(profile["provider"])
        creds = self.secrets.get_credentials(profile_id)
        sym = symbol.strip().upper()
        today_ist = datetime.now(IST).date()
        cov = self.query.get_symbol_coverage(sym).get("timeframes", {})

        jobs_created: list[str] = []
        rows_written_total = 0

        async def _sync_tf(tf: str, default_days: int, fetch_live_intra: bool) -> int:
            info = cov.get(tf)
            if info and info.get("max_ts_utc_us"):
                last_dt = datetime.fromtimestamp(info["max_ts_utc_us"] / 1e6, IST).date()
                from_dt = max(last_dt - timedelta(days=1), today_ist - timedelta(days=3650))
            else:
                from_dt = today_ist - timedelta(days=default_days)
            from_dt = min(from_dt, today_ist)

            frames: list[pl.DataFrame] = []
            req_hist = HistoricalDownloadRequest(
                asset_class=asset_class,
                symbol=sym,
                exchange=exchange,
                interval=tf,
                from_date=from_dt,
                to_date=today_ist,
            )
            try:
                df_hist = await adapter.fetch_historical_underlying(req_hist, creds)
                if not df_hist.is_empty():
                    frames.append(df_hist)
            except Exception:
                pass

            if fetch_live_intra and hasattr(adapter, "fetch_intraday_underlying"):
                try:
                    df_live = await adapter.fetch_intraday_underlying(req_hist, creds)
                    if not df_live.is_empty():
                        frames.append(df_live)
                except Exception:
                    pass

            if not frames:
                return 0
            combined = pl.concat(frames).sort("ts_utc_us").unique(subset=["ts_utc_us"], keep="last")
            self.vault.write_underlying_batch(combined)
            return int(combined.height)

        spec = {
            "mode": "INCREMENTAL_SYNC",
            "profile_id": profile_id,
            "symbol": sym,
            "asset_class": asset_class,
            "exchange": exchange,
        }
        job_id = self.state.create_download_job(profile["provider"], spec, total_chunks=2)
        self.state.update_download_progress(job_id, status="RUNNING")
        try:
            if include_intraday_1m:
                rows_written_total += await _sync_tf("1m", lookback_days_new, include_live_today)
                self.state.update_download_progress(job_id, status="RUNNING", completed_chunks=1, rows_written=rows_written_total)
            if include_daily:
                rows_written_total += await _sync_tf("1d", max(lookback_days_new, 730), False)
            self.state.update_download_progress(job_id, status="DONE", completed_chunks=2, rows_written=rows_written_total)
            jobs_created.append(job_id)
        except Exception as exc:
            self.state.update_download_progress(job_id, status="FAILED", error_text=str(exc))
            raise

        updated_cov = self.query.get_symbol_coverage(sym)
        await self.ws_hub.broadcast("vault_synced", {"symbol": sym, "rows_merged": rows_written_total, "coverage": updated_cov})
        return {"symbol": sym, "job_id": job_id, "rows_merged": rows_written_total, "coverage": updated_cov}

    def live_sync_status(self) -> dict[str, Any]:
        return dict(self._live_sync_cfg)

    async def start_live_sync(
        self,
        *,
        profile_id: str,
        items: list[dict[str, str]],
        interval_sec: int = 60,
    ) -> dict[str, Any]:
        await self.stop_live_sync()
        clean_sec = max(15, int(interval_sec))
        self._live_sync_cfg = {
            "enabled": True,
            "profile_id": profile_id,
            "interval_sec": clean_sec,
            "symbols": items,
            "last_run_at": None,
            "last_summary": None,
        }

        async def _loop() -> None:
            while self._live_sync_cfg.get("enabled"):
                results = []
                for it in self._live_sync_cfg.get("symbols", []):
                    if not self._live_sync_cfg.get("enabled"):
                        break
                    try:
                        r = await self.sync_symbol_incremental(
                            profile_id=profile_id,
                            symbol=it["symbol"],
                            asset_class=it.get("asset_class", "EQ"),
                            exchange=it.get("exchange", "NSE"),
                            include_daily=False,
                            include_intraday_1m=True,
                            include_live_today=True,
                        )
                        results.append({"symbol": r["symbol"], "rows": r["rows_merged"]})
                    except Exception as exc:
                        results.append({"symbol": it.get("symbol"), "error": str(exc)})
                self._live_sync_cfg["last_run_at"] = datetime.now(IST).isoformat()
                self._live_sync_cfg["last_summary"] = results
                await asyncio.sleep(clean_sec)

        self._live_sync_task = asyncio.create_task(_loop())
        return self.live_sync_status()

    async def stop_live_sync(self) -> dict[str, Any]:
        self._live_sync_cfg["enabled"] = False
        if self._live_sync_task and not self._live_sync_task.done():
            self._live_sync_task.cancel()
            try:
                await self._live_sync_task
            except asyncio.CancelledError:
                pass
        self._live_sync_task = None
        return self.live_sync_status()
