from datetime import date
import gzip
import io
import json
from typing import Any
from urllib.parse import quote
import polars as pl

from app.core.rate_limiter import RateLimitRule
from app.core.types import to_paise
from app.ports.broker_port import HistoricalDownloadRequest, OrderIntent
from app.adapters.brokers.base import (
    BaseBrokerAdapter,
    iso_to_utc_us,
    iter_date_chunks,
    rows_to_options_df,
    rows_to_underlying_df,
)

UPSTOX_INTERVAL_V3 = {
    "1m": ("minutes", "1"),
    "3m": ("minutes", "3"),
    "5m": ("minutes", "5"),
    "15m": ("minutes", "15"),
    "30m": ("minutes", "30"),
    "1h": ("hours", "1"),
    "1d": ("days", "1"),
}

UPSTOX_EXPIRED_INTERVAL = {
    "1m": "1minute",
    "3m": "3minute",
    "5m": "5minute",
    "15m": "15minute",
    "30m": "30minute",
    "1d": "day",
}

INDEX_INSTRUMENT_KEYS = {
    "NIFTY": "NSE_INDEX|Nifty 50",
    "NIFTY 50": "NSE_INDEX|Nifty 50",
    "NIFTY50": "NSE_INDEX|Nifty 50",
    "BANKNIFTY": "NSE_INDEX|Nifty Bank",
    "NIFTY BANK": "NSE_INDEX|Nifty Bank",
    "FINNIFTY": "NSE_INDEX|Nifty Fin Service",
    "MIDCPNIFTY": "NSE_INDEX|NIFTY MID SELECT",
    "INDIAVIX": "NSE_INDEX|India VIX",
    "SENSEX": "BSE_INDEX|SENSEX",
    "BANKEX": "BSE_INDEX|BANKEX",
}


class UpstoxV3Adapter(BaseBrokerAdapter):
    """Upstox API v3 + Upstox Plus Expired Instruments adapter."""

    provider_id = "upstox_v3"
    display_name = "Upstox API v3 (+ Plus Expired F&O)"
    rate_rules = [
        RateLimitRule(window_seconds=1.0, max_requests=45),
        RateLimitRule(window_seconds=60.0, max_requests=480),
        RateLimitRule(window_seconds=1800.0, max_requests=1950),
    ]

    def __init__(self, client=None) -> None:
        super().__init__(client=client)
        self._instrument_key_cache: dict[tuple[str, str], str] | None = None

    async def _resolve_instrument_key(self, req: HistoricalDownloadRequest) -> str:
        if req.instrument_key:
            return req.instrument_key
        sym = req.symbol.strip().upper()
        if req.asset_class.upper() == "INDEX" or sym in INDEX_INSTRUMENT_KEYS:
            if sym in INDEX_INSTRUMENT_KEYS:
                return INDEX_INSTRUMENT_KEYS[sym]
        target_seg = (
            f"{req.exchange.upper()}_{'INDEX' if req.asset_class == 'INDEX' else ('FO' if req.asset_class in ('FUT', 'OPT') else 'EQ')}"
        )
        if self._instrument_key_cache is None:
            try:
                master_df = await self.fetch_instrument_master()
                cache: dict[tuple[str, str], str] = {}
                for row in master_df.iter_rows(named=True):
                    seg = str(row.get("segment") or "").upper()
                    tsym = str(row.get("trading_symbol") or "").upper()
                    ikey = str(row.get("instrument_key") or "")
                    if seg and tsym and ikey:
                        cache[(seg, tsym)] = ikey
                self._instrument_key_cache = cache
            except Exception:
                self._instrument_key_cache = {}
        return self._instrument_key_cache.get(
            (target_seg, sym),
            f"{req.exchange}_{req.asset_class}|{req.symbol}",
        )

    def capabilities(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "display_name": self.display_name,
            "supports_equity_historical": True,
            "supports_expired_options": True,
            "supports_expired_futures": True,
            "supports_rolling_options": False,
            "supports_live_wss": True,
            "supports_orders": True,
            "required_fields": ["access_token"],
        }

    @staticmethod
    def _headers(creds: dict[str, str]) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {creds.get('access_token', '')}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    async def fetch_instrument_master(self) -> pl.DataFrame:
        client = await self._http()
        resp = await client.get("https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz")
        resp.raise_for_status()
        raw = json.loads(gzip.GzipFile(fileobj=io.BytesIO(resp.content)).read().decode("utf-8"))
        return pl.DataFrame(raw)

    async def fetch_historical_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        unit, iv = UPSTOX_INTERVAL_V3.get(req.interval, ("minutes", "1"))
        # Upstox applies a calendar-month bound; 30 inclusive dates can cross
        # that bound around short months (e.g. Jan 31 → Mar 1).
        max_days = 29 if unit == "minutes" and int(iv) <= 15 else (90 if unit in ("minutes", "hours") else 3600)
        resolved_key = await self._resolve_instrument_key(req)
        ikey = quote(resolved_key, safe="")
        seg = f"{req.exchange}_{'INDEX' if req.asset_class == 'INDEX' else ('FO' if req.asset_class == 'FUT' else 'EQ')}"

        rows: list[dict[str, Any]] = []
        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, max_days):
            url = f"https://api.upstox.com/v3/historical-candle/{ikey}/{unit}/{iv}/{c_end.isoformat()}/{c_start.isoformat()}"
            payload = await self.request_json("GET", url, headers=self._headers(credentials))
            for c in payload.get("data", {}).get("candles", []):
                rows.append(
                    self.build_underlying_row(
                        symbol=req.symbol,
                        exchange=req.exchange,
                        segment=seg,
                        timeframe=req.interval,
                        ts_utc_us=iso_to_utc_us(c[0]),
                        open_px=c[1],
                        high_px=c[2],
                        low_px=c[3],
                        close_px=c[4],
                        volume=c[5],
                        oi=c[6] if len(c) > 6 else 0,
                        source="upstox_v3",
                    )
                )
        return rows_to_underlying_df(rows)

    async def fetch_intraday_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        """Fetch today's live intraday candles from Upstox v3 into canonical Parquet schema."""
        unit, iv = UPSTOX_INTERVAL_V3.get(req.interval, ("minutes", "1"))
        resolved_key = await self._resolve_instrument_key(req)
        ikey = quote(resolved_key, safe="")
        seg = f"{req.exchange}_{'INDEX' if req.asset_class == 'INDEX' else ('FO' if req.asset_class == 'FUT' else 'EQ')}"
        url = f"https://api.upstox.com/v3/historical-candle/intraday/{ikey}/{unit}/{iv}"
        try:
            payload = await self.request_json("GET", url, headers=self._headers(credentials))
        except Exception:
            return pl.DataFrame()
        rows: list[dict[str, Any]] = []
        for c in payload.get("data", {}).get("candles", []):
            rows.append(
                self.build_underlying_row(
                    symbol=req.symbol,
                    exchange=req.exchange,
                    segment=seg,
                    timeframe=req.interval,
                    ts_utc_us=iso_to_utc_us(c[0]),
                    open_px=c[1],
                    high_px=c[2],
                    low_px=c[3],
                    close_px=c[4],
                    volume=c[5],
                    oi=c[6] if len(c) > 6 else 0,
                    source="upstox_v3",
                )
            )
        return rows_to_underlying_df(rows)

    async def fetch_expired_expiries(self, instrument_key: str, credentials: dict[str, str]) -> list[str]:
        url = "https://api.upstox.com/v2/expired-instruments/expiries"
        payload = await self.request_json(
            "GET", url, headers=self._headers(credentials), params={"instrument_key": instrument_key}
        )
        return list(payload.get("data", []))

    async def fetch_expired_option_contracts(
        self, instrument_key: str, expiry_date: date, credentials: dict[str, str]
    ) -> list[dict[str, Any]]:
        url = "https://api.upstox.com/v2/expired-instruments/option/contract"
        payload = await self.request_json(
            "GET",
            url,
            headers=self._headers(credentials),
            params={"instrument_key": instrument_key, "expiry_date": expiry_date.isoformat()},
        )
        return list(payload.get("data", []))

    async def fetch_expired_future_contracts(
        self, instrument_key: str, expiry_date: date, credentials: dict[str, str]
    ) -> list[dict[str, Any]]:
        payload = await self.request_json(
            "GET",
            "https://api.upstox.com/v2/expired-instruments/future/contract",
            headers=self._headers(credentials),
            params={"instrument_key": instrument_key, "expiry_date": expiry_date.isoformat()},
        )
        return list(payload.get("data", []))

    async def fetch_historical_future(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str], expired: bool = False
    ) -> pl.DataFrame:
        """Fetch an active or expired futures contract into expiry-aware rows."""
        unit, iv = UPSTOX_INTERVAL_V3.get(req.interval, ("minutes", "1"))
        resolved_key = quote(req.instrument_key or "", safe="")
        rows: list[dict[str, Any]] = []
        max_days = 29 if expired or unit == "minutes" else 3600
        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, max_days):
            if expired:
                interval = UPSTOX_EXPIRED_INTERVAL.get(req.interval, "1minute")
                url = f"https://api.upstox.com/v2/expired-instruments/historical-candle/{resolved_key}/{interval}/{c_end.isoformat()}/{c_start.isoformat()}"
            else:
                url = f"https://api.upstox.com/v3/historical-candle/{resolved_key}/{unit}/{iv}/{c_end.isoformat()}/{c_start.isoformat()}"
            payload = await self.request_json("GET", url, headers=self._headers(credentials))
            for candle in payload.get("data", {}).get("candles", []):
                rows.append({
                    "underlying": req.symbol.upper(), "expiry": req.expiry or c_end,
                    "instrument_key": req.instrument_key or "", "timeframe": req.interval,
                    "ts_utc_us": iso_to_utc_us(candle[0]), "open_paise": to_paise(candle[1]),
                    "high_paise": to_paise(candle[2]), "low_paise": to_paise(candle[3]),
                    "close_paise": to_paise(candle[4]), "volume": int(candle[5] or 0),
                    "oi": int(candle[6]) if len(candle) > 6 and candle[6] is not None else -1,
                    "source": "upstox_expired" if expired else "upstox_v3",
                })
        return pl.DataFrame(rows) if rows else pl.DataFrame()

    async def fetch_active_option_contracts(self, instrument_key: str, credentials: dict[str, str]) -> list[dict[str, Any]]:
        """Return current and upcoming option contracts from Upstox's live contract master."""
        payload = await self.request_json(
            "GET",
            "https://api.upstox.com/v2/option/contract",
            headers=self._headers(credentials),
            params={"instrument_key": instrument_key},
        )
        return list(payload.get("data", []))

    async def fetch_active_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        """Fetch candles for a currently listed option with the V3 history endpoint."""
        unit, iv = UPSTOX_INTERVAL_V3.get(req.interval, ("minutes", "1"))
        ikey = quote(req.instrument_key or "", safe="")
        opt_int8 = 1 if (req.option_type or "CE").upper() == "CE" else -1
        max_days = 29 if unit == "minutes" and int(iv) <= 15 else 3600
        rows: list[dict[str, Any]] = []
        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, max_days):
            url = f"https://api.upstox.com/v3/historical-candle/{ikey}/{unit}/{iv}/{c_end.isoformat()}/{c_start.isoformat()}"
            payload = await self.request_json("GET", url, headers=self._headers(credentials))
            for candle in payload.get("data", {}).get("candles", []):
                rows.append({
                    "underlying": req.symbol.upper(),
                    "expiry": req.expiry or c_end,
                    "strike_paise": int(req.strike_paise or 0),
                    "option_type": opt_int8,
                    "timeframe": req.interval,
                    "ts_utc_us": iso_to_utc_us(candle[0]),
                    "open_paise": to_paise(candle[1]),
                    "high_paise": to_paise(candle[2]),
                    "low_paise": to_paise(candle[3]),
                    "close_paise": to_paise(candle[4]),
                    "volume": int(candle[5] or 0),
                    "oi": int(candle[6]) if len(candle) > 6 and candle[6] is not None else -1,
                    "iv_bps": -1,
                    "spot_paise": -1,
                    "source": "upstox_v3",
                })
        return rows_to_options_df(rows)

    async def fetch_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        iv = UPSTOX_INTERVAL_V3.get(req.interval)
        exp_iv = UPSTOX_EXPIRED_INTERVAL.get(req.interval, "1minute")
        ikey = quote(req.instrument_key or "", safe="")
        opt_int8 = 1 if (req.option_type or "CE").upper() == "CE" else -1

        rows: list[dict[str, Any]] = []
        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, 29):
            url = (
                f"https://api.upstox.com/v2/expired-instruments/historical-candle/"
                f"{ikey}/{exp_iv}/{c_end.isoformat()}/{c_start.isoformat()}"
            )
            payload = await self.request_json("GET", url, headers=self._headers(credentials))
            for c in payload.get("data", {}).get("candles", []):
                oi_val = int(c[6]) if len(c) > 6 and c[6] is not None else -1
                rows.append({
                    "underlying": req.symbol.upper(),
                    "expiry": req.expiry or c_end,
                    "strike_paise": int(req.strike_paise or 0),
                    "option_type": opt_int8,
                    "timeframe": req.interval,
                    "ts_utc_us": iso_to_utc_us(c[0]),
                    "open_paise": to_paise(c[1]),
                    "high_paise": to_paise(c[2]),
                    "low_paise": to_paise(c[3]),
                    "close_paise": to_paise(c[4]),
                    "volume": int(c[5] or 0),
                    "oi": oi_val if oi_val > 0 else -1,
                    "iv_bps": -1,
                    "spot_paise": -1,
                    "source": "upstox_expired",
                })
        return rows_to_options_df(rows)

    async def place_order(self, intent: OrderIntent, credentials: dict[str, str]) -> dict[str, Any]:
        body = {
            "quantity": intent.quantity,
            "product": "I" if intent.product == "INTRADAY" else "D",
            "validity": "DAY",
            "price": round(intent.price_paise / 100.0, 2),
            "tag": intent.tag,
            "instrument_token": intent.instrument_key,
            "order_type": intent.order_type,
            "transaction_type": intent.side,
            "disclosed_quantity": 0,
            "trigger_price": round(intent.trigger_price_paise / 100.0, 2),
            "is_amo": False,
        }
        return await self.request_json(
            "POST", "https://api.upstox.com/v3/order/place", headers=self._headers(credentials), json_body=body
        )
