from pathlib import Path
import duckdb
import polars as pl

TIMEFRAME_SECONDS = {
    "1m": 60,
    "3m": 180,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
}


class VaultQueryService:
    """Vectorized DuckDB analytical query layer over ZSTD Parquet Vault."""

    def __init__(self, vault_dir: Path) -> None:
        self.vault_dir = Path(vault_dir)
        self.underlying_glob = (self.vault_dir / "bars_underlying" / "**" / "*.parquet").as_posix()
        self.options_glob = (self.vault_dir / "bars_options" / "**" / "*.parquet").as_posix()
        self.futures_glob = (self.vault_dir / "bars_futures" / "**" / "*.parquet").as_posix()
        self._expiries_cache: dict[tuple[str, str], tuple[float, list[dict]]] = {}
        self._underlyings_cache: tuple[float, list[str]] | None = None

    def list_option_underlyings(self) -> list[str]:
        import time as _t

        if self._underlyings_cache and (_t.monotonic() - self._underlyings_cache[0]) < 120.0:
            return self._underlyings_cache[1]
        opt_dir = self.vault_dir / "bars_options"
        if not self._has_parquets(opt_dir):
            return []
        # Fast hive folder check first (avoids scanning full 6GB dataset)
        hive_names = sorted(
            p.name.split("=", 1)[1].upper()
            for p in opt_dir.iterdir()
            if p.is_dir() and p.name.lower().startswith("underlying=")
        ) if opt_dir.exists() else []
        if hive_names:
            self._underlyings_cache = (_t.monotonic(), hive_names)
            return hive_names
        cov = self.get_coverage_summary()
        items = sorted({row["underlying"] for row in cov.get("options", []) if row.get("underlying")})
        self._underlyings_cache = (_t.monotonic(), items)
        return items

    def _has_parquets(self, folder: Path) -> bool:
        return any(folder.rglob("*.parquet"))

    def get_underlying_candles(
        self,
        symbol: str,
        timeframe: str = "1m",
        start_utc_us: int | None = None,
        end_utc_us: int | None = None,
        segment: str | None = None,
        limit_bars: int | None = None,
    ) -> pl.DataFrame:
        if not self._has_parquets(self.vault_dir / "bars_underlying"):
            return pl.DataFrame()

        con = duckdb.connect(":memory:")
        try:
            where = ["symbol = ?", "timeframe = ?"]
            params: list = [symbol, "1d" if timeframe == "1d" else "1m"]
            if segment:
                where.append("segment = ?")
                params.append(segment)
            if start_utc_us is not None:
                where.append("ts_utc_us >= ?")
                params.append(start_utc_us)
            if end_utc_us is not None:
                where.append("ts_utc_us <= ?")
                params.append(end_utc_us)
            where_sql = " AND ".join(where)

            if timeframe in ("1m", "1d"):
                q = f"""
                    SELECT symbol, exchange, segment, timeframe, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, source
                    FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                    WHERE {where_sql}
                    ORDER BY ts_utc_us ASC
                """
                df = con.sql(q, params=params).pl()
                return df.tail(limit_bars) if limit_bars and limit_bars > 0 else df

            bucket_us = TIMEFRAME_SECONDS.get(timeframe, 300) * 1_000_000
            # Align buckets to NSE 09:15 IST (03:45 UTC = 13500s) so 15m/30m/1h match Upstox/Dhan/TradingView
            nse_offset_us = 13_500 * 1_000_000
            q = f"""
                SELECT
                    any_value(symbol) AS symbol,
                    any_value(exchange) AS exchange,
                    any_value(segment) AS segment,
                    '{timeframe}' AS timeframe,
                    (((ts_utc_us - {nse_offset_us}) // {bucket_us}) * {bucket_us}) + {nse_offset_us} AS ts_utc_us,
                    arg_min(open_paise, ts_utc_us) AS open_paise,
                    max(high_paise) AS high_paise,
                    min(low_paise) AS low_paise,
                    arg_max(close_paise, ts_utc_us) AS close_paise,
                    sum(volume)::BIGINT AS volume,
                    arg_max(oi, ts_utc_us) AS oi
                FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                WHERE {where_sql}
                GROUP BY 5
                ORDER BY ts_utc_us ASC
            """
            df = con.sql(q, params=params).pl()
            return df.tail(limit_bars) if limit_bars and limit_bars > 0 else df
        finally:
            con.close()

    def get_symbol_coverage(self, symbol: str) -> dict:
        """Return min/max UTC timestamps & bar counts stored in Vault for a symbol across 1m & 1d."""
        out: dict[str, dict] = {}
        if not self._has_parquets(self.vault_dir / "bars_underlying"):
            return {"symbol": symbol.upper(), "timeframes": out}
        con = duckdb.connect(":memory:")
        try:
            rows = con.execute(
                f"""
                SELECT timeframe, COUNT(*) AS rows, MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                WHERE UPPER(symbol) = ?
                GROUP BY timeframe
                ORDER BY timeframe
                """,
                [symbol.strip().upper()],
            ).fetchall()
            from datetime import datetime, timedelta, timezone

            ist = timezone(timedelta(hours=5, minutes=30))
            for tf, cnt, mn, mx in rows:
                out[tf] = {
                    "rows": int(cnt),
                    "min_ts_utc_us": int(mn),
                    "max_ts_utc_us": int(mx),
                    "min_date_ist": datetime.fromtimestamp(mn / 1e6, ist).strftime("%Y-%m-%d %H:%M"),
                    "max_date_ist": datetime.fromtimestamp(mx / 1e6, ist).strftime("%Y-%m-%d %H:%M"),
                }
            return {"symbol": symbol.upper(), "timeframes": out}
        finally:
            con.close()

    def get_option_chain_slice(
        self,
        underlying: str,
        ts_utc_us: int,
        expiry: str | None = None,
        timeframe: str = "1m",
    ) -> pl.DataFrame:
        if not self._has_parquets(self.vault_dir / "bars_options"):
            return pl.DataFrame()

        con = duckdb.connect(":memory:")
        try:
            where = ["underlying = ?", "timeframe = ?", "ts_utc_us = ?"]
            params: list = [underlying.upper(), timeframe, ts_utc_us]
            if expiry:
                where.append("expiry = CAST(? AS DATE)")
                params.append(expiry)
            where_sql = " AND ".join(where)
            q = f"""
                SELECT underlying, expiry, strike_paise, option_type, ts_utc_us,
                       open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise, source
                FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                WHERE {where_sql}
                ORDER BY expiry ASC, strike_paise ASC, option_type DESC
            """
            return con.sql(q, params=params).pl()
        finally:
            con.close()

    def list_option_expiries(self, underlying: str, timeframe: str = "1m") -> list[dict]:
        """List all available expiries in bars_options for an underlying (newest first)."""
        import time as _t

        if not self._has_parquets(self.vault_dir / "bars_options"):
            return []
        from datetime import datetime, timedelta, timezone

        sym_key = underlying.strip().upper()
        tf_key = "1d" if timeframe == "1d" else "1m"
        cached = self._expiries_cache.get((sym_key, tf_key))
        if cached and (_t.monotonic() - cached[0]) < 120.0:
            return cached[1]

        ist = timezone(timedelta(hours=5, minutes=30))
        con = duckdb.connect(":memory:")
        try:
            rows = con.execute(
                f"""
                SELECT expiry, COUNT(*) AS rows, MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                WHERE UPPER(underlying) = ? AND timeframe = ?
                GROUP BY expiry
                ORDER BY expiry DESC
                """,
                [sym_key, tf_key],
            ).fetchall()
            out = [
                {
                    "expiry": r[0].isoformat(),
                    "rows": int(r[1]),
                    "min_date_ist": datetime.fromtimestamp(r[2] / 1e6, ist).strftime("%Y-%m-%d"),
                    "max_date_ist": datetime.fromtimestamp(r[3] / 1e6, ist).strftime("%Y-%m-%d"),
                }
                for r in rows
                if r[0] is not None
            ]
            self._expiries_cache[(sym_key, tf_key)] = (_t.monotonic(), out)
            return out
        finally:
            con.close()

    def get_historical_option_chain_view(
        self,
        underlying: str,
        expiry: str | None = None,
        at_ist: str | None = None,
        strike_count: int = 0,
        timeframe: str = "1m",
    ) -> dict:
        """Build a live-parity Option Chain snapshot at a historical IST timestamp from ZSTD Parquet."""
        from datetime import date, datetime, time, timedelta, timezone
        from app.engine.greeks import bs_delta, solve_iv

        ist = timezone(timedelta(hours=5, minutes=30))
        sym = underlying.strip().upper()
        requested_ist = at_ist.strip().replace("T", " ")[:16] if at_ist else None
        if not self._has_parquets(self.vault_dir / "bars_options"):
            return {"underlying": sym, "requested_ist": requested_ist, "chain": [], "expiries": []}

        expiries_meta = self.list_option_expiries(sym, timeframe=timeframe)
        if not expiries_meta and timeframe != "1d":
            timeframe = "1d"
            expiries_meta = self.list_option_expiries(sym, timeframe="1d")
        if not expiries_meta:
            return {"underlying": sym, "requested_ist": requested_ist, "chain": [], "expiries": []}

        rich_exp = next((e["expiry"] for e in expiries_meta if int(e.get("rows", 0)) >= 50000), None)
        chosen_exp = (
            expiry
            if expiry and any(e["expiry"] == expiry for e in expiries_meta)
            else (rich_exp or expiries_meta[0]["expiry"])
        )
        exp_date = date.fromisoformat(chosen_exp)
        years = sorted({exp_date.year - 1, exp_date.year, exp_date.year + 1})
        year_list = ", ".join(str(y) for y in years)
        tf = "1d" if timeframe == "1d" else "1m"

        # Resolve target timestamp in UTC microseconds
        if at_ist:
            clean_at = at_ist.strip().replace(" ", "T")
            if len(clean_at) == 10:
                clean_at += "T09:30"
            dt_naive = datetime.fromisoformat(clean_at[:16])
            target_dt = dt_naive.replace(tzinfo=ist)
        else:
            # Default: 09:30 IST on expiry day (or 15:15 if 09:30 not present)
            target_dt = datetime.combine(exp_date, time(9, 30), tzinfo=ist)
        requested_ist = target_dt.strftime("%Y-%m-%d %H:%M")
        target_us = int(target_dt.astimezone(timezone.utc).timestamp() * 1_000_000)

        con = duckdb.connect(":memory:")
        try:
            # Find closest bar <= target_us, or earliest >= target_us for that expiry
            ts_row = con.execute(
                f"""
                SELECT MAX(ts_utc_us)
                FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                WHERE underlying = ? AND timeframe = ? AND year IN ({year_list})
                  AND expiry = CAST(? AS DATE) AND ts_utc_us <= ?
                """,
                [sym, tf, chosen_exp, target_us],
            ).fetchone()
            matched_us = ts_row[0] if ts_row and ts_row[0] is not None else None
            if matched_us is None:
                ts_row2 = con.execute(
                    f"""
                    SELECT MIN(ts_utc_us)
                    FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                    WHERE underlying = ? AND timeframe = ? AND year IN ({year_list})
                      AND expiry = CAST(? AS DATE)
                    """,
                    [sym, tf, chosen_exp],
                ).fetchone()
                matched_us = ts_row2[0] if ts_row2 and ts_row2[0] is not None else None

            if matched_us is None:
                return {"underlying": sym, "expiry": chosen_exp, "timeframe": tf, "requested_ist": requested_ist, "chain": [], "expiries": expiries_meta}

            rows = con.execute(
                f"""
                SELECT strike_paise, option_type, open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise
                FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                WHERE underlying = ? AND timeframe = ? AND year IN ({year_list})
                  AND expiry = CAST(? AS DATE) AND ts_utc_us = ?
                ORDER BY strike_paise ASC, option_type DESC
                """,
                [sym, tf, chosen_exp, matched_us],
            ).fetchall()

            spot_paise = next((r[9] for r in rows if r[9] and r[9] > 0), 0)
            if spot_paise <= 0 and self._has_parquets(self.vault_dir / "bars_underlying"):
                sp_row = con.execute(
                    f"""
                    SELECT close_paise
                    FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                    WHERE symbol = ? AND timeframe = ? AND ts_utc_us <= ?
                    ORDER BY ts_utc_us DESC LIMIT 1
                    """,
                    [sym, tf, matched_us],
                ).fetchone()
                if sp_row and sp_row[0]:
                    spot_paise = int(sp_row[0])

            matched_dt = datetime.fromtimestamp(matched_us / 1e6, ist)
            exp_dt = datetime.combine(exp_date, time(15, 30), tzinfo=ist)
            tte = max((exp_dt - matched_dt).total_seconds() / (365.0 * 86400.0), 1.0 / (365.0 * 24.0))

            by_strike: dict[int, dict] = {}
            total_ce_oi = 0
            total_pe_oi = 0
            for st_p, opt_t, op, hi, lo, cl, vol, oi, iv_bps, _sp in rows:
                strike_rs = int(round(st_p / 100.0))
                slot = by_strike.setdefault(strike_rs, {"strike": strike_rs, "strike_paise": int(st_p), "ce": None, "pe": None})
                is_ce = int(opt_t) == 1
                px_rs = cl / 100.0
                if spot_paise > 0:
                    spot_rs = spot_paise / 100.0
                    sigma = (iv_bps / 10000.0) if (iv_bps and iv_bps > 0) else (solve_iv(px_rs, spot_rs, float(strike_rs), tte, is_ce) or 0.16)
                    delta = bs_delta(spot_rs, float(strike_rs), tte, sigma, is_ce)
                else:
                    sigma = (iv_bps / 10000.0) if (iv_bps and iv_bps > 0) else 0.0
                    delta = 0.0

                entry = {
                    "ltp": round(px_rs, 2),
                    "open": round(op / 100.0, 2),
                    "high": round(hi / 100.0, 2),
                    "low": round(lo / 100.0, 2),
                    "volume": int(vol or 0),
                    "oi": int(oi or 0),
                    "oi_lakh": round((oi or 0) / 100_000.0, 2),
                    "iv": round(sigma * 100.0, 2),
                    "delta": round(delta, 2),
                }
                if is_ce:
                    slot["ce"] = entry
                    total_ce_oi += int(oi or 0)
                else:
                    slot["pe"] = entry
                    total_pe_oi += int(oi or 0)

            step = 100 if sym in ("BANKNIFTY", "SENSEX", "BANKEX") else 50
            spot_rs = (spot_paise / 100.0) if spot_paise > 0 else 0.0
            strikes_sorted = sorted(by_strike.keys())
            atm_strike = (
                min(strikes_sorted, key=lambda s: abs(s - spot_rs))
                if spot_rs > 0 and strikes_sorted
                else (strikes_sorted[len(strikes_sorted) // 2] if strikes_sorted else 0)
            )
            if strikes_sorted and strike_count > 0:
                atm_idx = strikes_sorted.index(atm_strike) if atm_strike in strikes_sorted else len(strikes_sorted) // 2
                lo_idx = max(0, atm_idx - strike_count)
                hi_idx = min(len(strikes_sorted), atm_idx + strike_count + 1)
                strikes_sorted = strikes_sorted[lo_idx:hi_idx]

            pcr = round(total_pe_oi / total_ce_oi, 2) if total_ce_oi > 0 else 0.0
            return {
                "underlying": sym,
                "expiry": chosen_exp,
                "timeframe": tf,
                "requested_ist": requested_ist,
                "matched_ts_utc_us": int(matched_us),
                "matched_ist": matched_dt.strftime("%Y-%m-%d %H:%M"),
                "match_status": "exact" if int(matched_us) == target_us else "previous" if int(matched_us) < target_us else "first_available",
                "spot": round(spot_rs, 2),
                "atm_strike": atm_strike,
                "strike_step": step,
                "total_ce_oi": total_ce_oi,
                "total_pe_oi": total_pe_oi,
                "pcr": pcr,
                "expiries": expiries_meta,
                "chain": [by_strike[s] for s in strikes_sorted],
            }
        finally:
            con.close()

    def get_option_contract_candles(
        self,
        underlying: str,
        expiry: str,
        strike_paise: int,
        option_type: int,
        timeframe: str = "5m",
        limit_bars: int | None = None,
        start_utc_us: int | None = None,
        end_utc_us: int | None = None,
    ) -> pl.DataFrame:
        """Fetch historical OHLCV+OI bars for a specific option contract, resampled to requested timeframe."""
        if not self._has_parquets(self.vault_dir / "bars_options"):
            return pl.DataFrame()
        from datetime import date

        sym = underlying.strip().upper()
        exp_d = date.fromisoformat(expiry)
        years = sorted({exp_d.year - 1, exp_d.year, exp_d.year + 1})
        year_list = ", ".join(str(y) for y in years)
        base_tf = "1d" if timeframe == "1d" else "1m"
        time_filter = ""
        time_params: list[int] = []
        if start_utc_us is not None:
            time_filter += " AND ts_utc_us >= ?"
            time_params.append(start_utc_us)
        if end_utc_us is not None:
            time_filter += " AND ts_utc_us <= ?"
            time_params.append(end_utc_us)

        con = duckdb.connect(":memory:")
        try:
            if timeframe in ("1m", "1d"):
                q = f"""
                    SELECT underlying, expiry, strike_paise, option_type, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise
                    FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                    WHERE underlying = ? AND timeframe = ? AND year IN ({year_list})
                      AND expiry = CAST(? AS DATE) AND strike_paise = ? AND option_type = ?
                      {time_filter}
                    ORDER BY ts_utc_us ASC
                """
                df = con.sql(q, params=[sym, base_tf, expiry, strike_paise, option_type, *time_params]).pl()
                return df.tail(limit_bars) if limit_bars and limit_bars > 0 else df

            bucket_us = TIMEFRAME_SECONDS.get(timeframe, 300) * 1_000_000
            nse_offset_us = 13_500 * 1_000_000
            q = f"""
                SELECT
                    any_value(underlying) AS underlying,
                    any_value(expiry) AS expiry,
                    any_value(strike_paise) AS strike_paise,
                    any_value(option_type) AS option_type,
                    (((ts_utc_us - {nse_offset_us}) // {bucket_us}) * {bucket_us}) + {nse_offset_us} AS ts_utc_us,
                    arg_min(open_paise, ts_utc_us) AS open_paise,
                    max(high_paise) AS high_paise,
                    min(low_paise) AS low_paise,
                    arg_max(close_paise, ts_utc_us) AS close_paise,
                    sum(volume)::BIGINT AS volume,
                    arg_max(oi, ts_utc_us) AS oi,
                    arg_max(iv_bps, ts_utc_us) AS iv_bps,
                    arg_max(spot_paise, ts_utc_us) AS spot_paise
                FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                WHERE underlying = ? AND timeframe = '1m' AND year IN ({year_list})
                  AND expiry = CAST(? AS DATE) AND strike_paise = ? AND option_type = ?
                  {time_filter}
                GROUP BY 5
                ORDER BY ts_utc_us ASC
            """
            df = con.sql(q, params=[sym, expiry, strike_paise, option_type, *time_params]).pl()
            return df.tail(limit_bars) if limit_bars and limit_bars > 0 else df
        finally:
            con.close()

    def get_coverage_summary(self) -> dict:
        import time as _t

        cached = getattr(self, "_coverage_cache", None)
        if cached and (_t.monotonic() - cached[0]) < 45.0:
            return cached[1]
        con = duckdb.connect(":memory:")
        summary: dict = {"underlying": [], "options": [], "futures": [], "total_bytes": 0}
        try:
            if self._has_parquets(self.vault_dir / "bars_underlying"):
                rows = con.execute(f"""
                    SELECT segment, timeframe, COUNT(DISTINCT symbol) AS symbols, COUNT(*) AS rows,
                           MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                    FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                    GROUP BY segment, timeframe
                    ORDER BY segment, timeframe
                """).fetchall()
                summary["underlying"] = [
                    {"segment": r[0], "timeframe": r[1], "symbols": r[2], "rows": r[3], "min_ts": r[4], "max_ts": r[5]}
                    for r in rows
                ]
            if self._has_parquets(self.vault_dir / "bars_options"):
                rows = con.execute(f"""
                    SELECT underlying, timeframe, COUNT(DISTINCT expiry) AS expiries, COUNT(*) AS rows,
                           MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                    FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                    GROUP BY underlying, timeframe
                    ORDER BY underlying, timeframe
                """).fetchall()
                summary["options"] = [
                    {"underlying": r[0], "timeframe": r[1], "expiries": r[2], "rows": r[3], "min_ts": r[4], "max_ts": r[5]}
                    for r in rows
                ]
            if self._has_parquets(self.vault_dir / "bars_futures"):
                rows = con.execute(f"""
                    SELECT underlying, timeframe, COUNT(DISTINCT expiry) AS expiries, COUNT(*) AS rows,
                           MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                    FROM read_parquet('{self.futures_glob}')
                    GROUP BY underlying, timeframe
                    ORDER BY underlying, timeframe
                """).fetchall()
                summary["futures"] = [
                    {"underlying": r[0], "timeframe": r[1], "expiries": r[2], "rows": r[3], "min_ts": r[4], "max_ts": r[5]}
                    for r in rows
                ]
            summary["total_bytes"] = sum(p.stat().st_size for p in self.vault_dir.rglob("*.parquet"))
            self._coverage_cache = (_t.monotonic(), summary)
            return summary
        finally:
            con.close()

    def get_vault_inventory(
        self,
        dataset: str = "ALL",
        asset_class: str = "ALL",
        exchange: str = "ALL",
        search: str = "",
        limit: int = 250,
        offset: int = 0,
        refresh: bool = False,
    ) -> dict:
        """Return an instrument/contract-level inventory of locally stored bars."""
        import time as _t

        cache = getattr(self, "_inventory_cache", None)
        if refresh or not cache or (_t.monotonic() - cache[0]) >= 30.0:
            con = duckdb.connect(":memory:")
            rows_out: list[dict] = []
            index_roots = {
                "NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50", "NIFTYNEXT50",
                "NIFTY50", "SENSEX", "BANKEX", "INDIAVIX",
            }
            try:
                if self._has_parquets(self.vault_dir / "bars_underlying"):
                    rows = con.execute(f"""
                        SELECT segment, exchange, symbol, timeframe, COUNT(*) AS bar_count,
                               MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                        FROM read_parquet('{self.underlying_glob}', hive_partitioning=true)
                        GROUP BY segment, exchange, symbol, timeframe
                    """).fetchall()
                    for segment, exch, symbol, timeframe, count, min_ts, max_ts in rows:
                        rows_out.append({
                            "dataset": "SPOT",
                            "asset_class": "INDEX" if "INDEX" in str(segment).upper() else "STOCK",
                            "exchange": str(exch or ("BSE" if str(segment).upper().startswith("BSE") else "NSE")).upper(),
                            "symbol": str(symbol), "timeframe": str(timeframe), "expiry": None,
                            "strike": None, "option_type": None, "rows": int(count),
                            "min_ts": int(min_ts) if min_ts is not None else None,
                            "max_ts": int(max_ts) if max_ts is not None else None,
                        })

                if self._has_parquets(self.vault_dir / "bars_options"):
                    rows = con.execute(f"""
                        SELECT underlying, timeframe, expiry, strike_paise, option_type,
                               COUNT(*) AS bar_count, MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                        FROM read_parquet('{self.options_glob}', hive_partitioning=true)
                        GROUP BY underlying, timeframe, expiry, strike_paise, option_type
                    """).fetchall()
                    for underlying, timeframe, expiry, strike_paise, opt_type, count, min_ts, max_ts in rows:
                        symbol = str(underlying).upper()
                        root = symbol.removesuffix(".BSE")
                        rows_out.append({
                            "dataset": "OPTIONS",
                            "asset_class": "INDEX" if root in index_roots else "STOCK",
                            "exchange": "BSE" if symbol.endswith(".BSE") or root in {"SENSEX", "BANKEX"} else "NSE",
                            "symbol": str(underlying), "timeframe": str(timeframe),
                            "expiry": expiry.isoformat() if hasattr(expiry, "isoformat") else (str(expiry) if expiry is not None else None),
                            "strike": float(strike_paise) / 100 if strike_paise is not None else None,
                            "option_type": "CE" if int(opt_type or 0) > 0 else "PE",
                            "rows": int(count), "min_ts": int(min_ts) if min_ts is not None else None,
                            "max_ts": int(max_ts) if max_ts is not None else None,
                        })

                if self._has_parquets(self.vault_dir / "bars_futures"):
                    rows = con.execute(f"""
                        SELECT underlying, timeframe, expiry, COUNT(*) AS bar_count,
                               MIN(ts_utc_us) AS min_ts, MAX(ts_utc_us) AS max_ts
                        FROM read_parquet('{self.futures_glob}', hive_partitioning=true)
                        GROUP BY underlying, timeframe, expiry
                    """).fetchall()
                    for underlying, timeframe, expiry, count, min_ts, max_ts in rows:
                        symbol = str(underlying).upper()
                        root = symbol.removesuffix(".BSE")
                        rows_out.append({
                            "dataset": "FUTURES",
                            "asset_class": "INDEX" if root in index_roots else "STOCK",
                            "exchange": "BSE" if symbol.endswith(".BSE") or root in {"SENSEX", "BANKEX"} else "NSE",
                            "symbol": str(underlying), "timeframe": str(timeframe),
                            "expiry": expiry.isoformat() if hasattr(expiry, "isoformat") else (str(expiry) if expiry is not None else None),
                            "strike": None, "option_type": None, "rows": int(count),
                            "min_ts": int(min_ts) if min_ts is not None else None,
                            "max_ts": int(max_ts) if max_ts is not None else None,
                        })

                total_bytes = sum(p.stat().st_size for p in self.vault_dir.rglob("*.parquet"))
                rows_out.sort(key=lambda item: (
                    item["dataset"], item["exchange"], item["symbol"], item["timeframe"],
                    item["expiry"] or "", item["strike"] if item["strike"] is not None else -1,
                    item["option_type"] or "",
                ))
                self._inventory_cache = (_t.monotonic(), rows_out, total_bytes)
            finally:
                con.close()
        else:
            rows_out, total_bytes = cache[1], cache[2]

        dataset_key = dataset.strip().upper()
        asset_key = asset_class.strip().upper()
        exchange_key = exchange.strip().upper()
        query = search.strip().casefold()
        filtered = [
            row for row in rows_out
            if (dataset_key in {"", "ALL"} or row["dataset"] == dataset_key)
            and (asset_key in {"", "ALL"} or row["asset_class"] == asset_key)
            and (exchange_key in {"", "ALL"} or row["exchange"] == exchange_key)
            and (not query or query in " ".join(str(row.get(k) or "") for k in (
                "symbol", "dataset", "asset_class", "exchange", "timeframe", "expiry", "strike", "option_type"
            )).casefold())
        ]
        safe_limit = max(1, min(int(limit), 1000))
        safe_offset = max(0, int(offset))
        return {
            "items": filtered[safe_offset:safe_offset + safe_limit],
            "total_items": len(filtered),
            "total_rows": sum(row["rows"] for row in filtered),
            "total_bytes": total_bytes,
            "limit": safe_limit,
            "offset": safe_offset,
        }
