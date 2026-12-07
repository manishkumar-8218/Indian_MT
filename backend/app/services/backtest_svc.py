from datetime import date, datetime, timedelta
import time
from typing import Any
from zoneinfo import ZoneInfo
import duckdb
import polars as pl

from app.adapters.storage.duckdb_query import VaultQueryService
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.core.types import date_to_utc_us
from app.engine.backtester import StrategySessionVM
from app.engine.dag_runner import DagSessionRunner
from app.engine.friction import FrictionConfig
from app.engine.strategy_spec import StrategyDagSpec, StrategySpec

IST = ZoneInfo("Asia/Kolkata")


class BacktestService:
    """Runs Python multi-leg / DAG backtests with streaming DuckDB day-batching over ZSTD Parquet Vault."""

    def __init__(self, query: VaultQueryService, state: SQLiteStateStore) -> None:
        self.query = query
        self.state = state

    def run(
        self,
        *,
        start_date: date,
        end_date: date,
        strategy: StrategySpec | None = None,
        dag: StrategyDagSpec | None = None,
        friction: FrictionConfig | None = None,
    ) -> dict[str, Any]:
        if dag is None and strategy is None:
            raise ValueError("Provide either `strategy` or `dag`")

        t0 = time.perf_counter()
        start_us = date_to_utc_us(start_date)
        end_us = date_to_utc_us(end_date) + 86_400 * 1_000_000

        underlying = (dag.strategies[0].underlying if dag else strategy.underlying).upper()  # type: ignore[union-attr]
        spot_df = self.query.get_underlying_candles(
            underlying, timeframe="1m", start_utc_us=start_us, end_utc_us=end_us
        )
        if spot_df.is_empty():
            raise ValueError(f"No underlying 1m bars found in Vault for {underlying} ({start_date} -> {end_date})")

        # Determine if ALL strategies only trade on expiry day (0-DTE) so we can skip non-expiry rows completely in SQL!
        specs = dag.strategies if dag is not None else [strategy]  # type: ignore[list-item]
        expiry_only_opt = all(getattr(s, "day_filter", "ALL_DAYS") == "EXPIRY_ONLY" for s in specs if s is not None)
        dte_01_opt = all(getattr(s, "day_filter", "ALL_DAYS") in ("EXPIRY_ONLY", "DTE_0_1") for s in specs if s is not None)

        # Group spot bars by IST calendar date for low-RAM day-batch DuckDB streaming
        spot_with_day = spot_df.sort("ts_utc_us").with_columns(
            pl.from_epoch("ts_utc_us", time_unit="us")
            .dt.replace_time_zone("UTC")
            .dt.convert_time_zone("Asia/Kolkata")
            .dt.date()
            .alias("_ist_day")
        )
        all_days = spot_with_day["_ist_day"].unique(maintain_order=True).to_list()

        expiry_dates_set: set[date] = set()
        if expiry_only_opt:
            expiry_dates_set = self._query_expiry_dates(underlying, start_date, end_date)
            all_days = [d for d in all_days if d in expiry_dates_set]

        if dag is not None:
            runner: StrategySessionVM | DagSessionRunner = DagSessionRunner(dag, friction=friction)
            snap = dag.model_dump(mode="json")
            dag_id = dag.id
        else:
            assert strategy is not None
            runner = StrategySessionVM(strategy, friction=friction, active_on_start=True)
            snap = strategy.model_dump(mode="json")
            dag_id = None

        # Stream in 8-day batches to keep Python memory tiny even across 89+ NIFTY expiries (116M+ rows)
        batch_size = 8
        for i in range(0, len(all_days), batch_size):
            batch_days = all_days[i : i + batch_size]
            if not batch_days:
                continue
            b_start_day = batch_days[0]
            b_end_day = batch_days[-1]
            spot_batch = spot_with_day.filter(pl.col("_ist_day").is_in(batch_days)).drop("_ist_day")
            if spot_batch.is_empty():
                continue
            b_start_us = int(spot_batch["ts_utc_us"].min())
            b_end_us = int(spot_batch["ts_utc_us"].max())
            opt_batch = self._load_options_range(
                underlying,
                b_start_us,
                b_end_us,
                b_start_day,
                b_end_day,
                expiry_only=expiry_only_opt,
                dte_01=dte_01_opt,
            )

            if isinstance(runner, DagSessionRunner):
                runner.step_batch(spot_batch, opt_batch)
            else:
                from app.engine.backtester import _index_options_by_ts

                opt_by_ts = _index_options_by_ts(opt_batch)
                for row in spot_batch.iter_rows(named=True):
                    runner.on_bar(int(row["ts_utc_us"]), int(row["close_paise"]), opt_by_ts, row)

        res = runner.finalize()
        duration_ms = int((time.perf_counter() - t0) * 1000)
        run_id = self.state.save_backtest_run(
            snapshot=snap,
            metrics=res["metrics"],
            trades=res["trades"],
            equity=res["equity"],
            duration_ms=duration_ms,
            dag_id=dag_id,
        )
        return {
            "run_id": run_id,
            "duration_ms": duration_ms,
            "snapshot": snap,
            "metrics": res["metrics"],
            "trades": res["trades"],
            "equity": res["equity"],
        }

    def _query_expiry_dates(self, underlying: str, start_date: date, end_date: date) -> set[date]:
        if not self.query._has_parquets(self.query.vault_dir / "bars_options"):
            return set()
        years = sorted({y for y in range(start_date.year, end_date.year + 2)})
        year_list = ", ".join(str(y) for y in years)
        con = duckdb.connect(":memory:")
        try:
            rows = con.sql(
                f"""
                SELECT DISTINCT expiry
                FROM read_parquet('{self.query.options_glob}', hive_partitioning=true)
                WHERE underlying = ?
                  AND timeframe = '1m'
                  AND year IN ({year_list})
                  AND expiry >= CAST(? AS DATE)
                  AND expiry <= CAST(? AS DATE)
                ORDER BY expiry ASC
                """,
                params=[underlying.upper(), start_date.isoformat(), end_date.isoformat()],
            ).fetchall()
            return {r[0] for r in rows if r[0] is not None}
        finally:
            con.close()

    def _load_options_range(
        self,
        underlying: str,
        start_us: int,
        end_us: int,
        start_date: date,
        end_date: date,
        *,
        expiry_only: bool = False,
        dte_01: bool = False,
    ) -> pl.DataFrame:
        if not self.query._has_parquets(self.query.vault_dir / "bars_options"):
            return pl.DataFrame()
        max_expiry = (end_date + (timedelta(days=2) if dte_01 else timedelta(days=45))).isoformat()
        years = sorted({y for y in range(start_date.year, end_date.year + 2)})
        year_list = ", ".join(str(y) for y in years)
        extra_filter = ""
        if expiry_only:
            extra_filter = "AND CAST(to_timestamp(ts_utc_us / 1000000.0) AT TIME ZONE 'Asia/Kolkata' AS DATE) = expiry"
        con = duckdb.connect(":memory:")
        try:
            q = f"""
                SELECT underlying, expiry, strike_paise, option_type, ts_utc_us,
                       open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise
                FROM read_parquet('{self.query.options_glob}', hive_partitioning=true)
                WHERE underlying = ?
                  AND timeframe = '1m'
                  AND year IN ({year_list})
                  AND expiry >= CAST(? AS DATE)
                  AND expiry <= CAST(? AS DATE)
                  AND ts_utc_us >= ? AND ts_utc_us <= ?
                  {extra_filter}
                ORDER BY ts_utc_us ASC
            """
            return con.sql(
                q, params=[underlying.upper(), start_date.isoformat(), max_expiry, start_us, end_us]
            ).pl()
        finally:
            con.close()
