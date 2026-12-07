from datetime import date
import os
from pathlib import Path
import shutil
import duckdb
import polars as pl
from huggingface_hub import HfApi, hf_hub_download

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from app.core.types import date_to_utc_us, expr_rupees_to_paise, expr_to_utc_us
from app.adapters.datasets.checkpoints import SeedCheckpoints
from app.adapters.datasets.hf_equities import SeedStats
from app.adapters.storage.parquet_vault import ParquetVault

HF_PAVAN_REPO = "Pavan2pk/nse-options-intraday"
HF_TRADEMARKK_REPO = "thetrademarkk/india-index-options-1m"

UNDERLYING_EXCHANGE = {
    "NIFTY": ("NSE", "NSE_INDEX"),
    "BANKNIFTY": ("NSE", "NSE_INDEX"),
    "FINNIFTY": ("NSE", "NSE_INDEX"),
    "MIDCPNIFTY": ("NSE", "NSE_INDEX"),
    "SENSEX": ("BSE", "BSE_INDEX"),
    "BANKEX": ("BSE", "BSE_INDEX"),
}


def normalize_pavan_df(raw: pl.DataFrame, cutoff_date: date) -> pl.DataFrame:
    """Normalize small/in-memory Pavan2pk rows to canonical bars_options schema."""
    if raw.is_empty():
        return pl.DataFrame()

    cutoff_us = date_to_utc_us(cutoff_date)
    df = raw.with_columns(
        expr_to_utc_us("timestamp", assumed_tz="Asia/Kolkata").alias("ts_utc_us"),
        pl.col("expiry").cast(pl.String).str.slice(0, 10).str.to_date("%Y-%m-%d").alias("_expiry"),
    ).filter(pl.col("ts_utc_us") >= cutoff_us)

    df = df.filter(
        pl.col("open").is_finite()
        & pl.col("high").is_finite()
        & pl.col("low").is_finite()
        & pl.col("close").is_finite()
        & pl.col("strike").is_finite()
    )
    if df.is_empty():
        return pl.DataFrame()

    tf_col = (
        pl.when(pl.col("granularity").cast(pl.String).str.contains("1d"))
        .then(pl.lit("1d"))
        .otherwise(pl.lit("1m"))
    )

    return df.select(
        pl.col("underlying").cast(pl.String).str.to_uppercase().alias("underlying"),
        pl.col("_expiry").alias("expiry"),
        expr_rupees_to_paise("strike").alias("strike_paise"),
        pl.when(pl.col("option_type").cast(pl.String).str.to_uppercase() == "CE")
        .then(pl.lit(1, dtype=pl.Int8))
        .otherwise(pl.lit(-1, dtype=pl.Int8))
        .alias("option_type"),
        tf_col.alias("timeframe"),
        pl.col("ts_utc_us"),
        expr_rupees_to_paise("open").alias("open_paise"),
        expr_rupees_to_paise("high").alias("high_paise"),
        expr_rupees_to_paise("low").alias("low_paise"),
        expr_rupees_to_paise("close").alias("close_paise"),
        pl.col("volume").cast(pl.Float64).fill_nan(0.0).fill_null(0.0).round(0).cast(pl.Int64).alias("volume"),
        pl.col("oi").cast(pl.Float64).fill_nan(-1.0).fill_null(-1.0).round(0).cast(pl.Int64).alias("oi"),
        pl.lit(-1, dtype=pl.Int32).alias("iv_bps"),
        pl.lit(-1, dtype=pl.Int64).alias("spot_paise"),
        pl.lit("hf_pavan").alias("source"),
    )


def normalize_trademarkk_df(raw: pl.DataFrame, cutoff_date: date) -> pl.DataFrame:
    """Normalize small/in-memory thetrademarkk option rows to canonical bars_options schema."""
    if raw.is_empty():
        return pl.DataFrame()

    cutoff_us = date_to_utc_us(cutoff_date)
    df = raw.with_columns(
        expr_to_utc_us("timestamp", assumed_tz="Asia/Kolkata").alias("ts_utc_us"),
        pl.col("expiry").cast(pl.String).str.slice(0, 10).str.to_date("%Y-%m-%d").alias("_expiry"),
    ).filter(pl.col("ts_utc_us") >= cutoff_us)

    df = df.filter(
        pl.col("open").is_finite()
        & pl.col("high").is_finite()
        & pl.col("low").is_finite()
        & pl.col("close").is_finite()
        & pl.col("strike").is_finite()
    )
    if df.is_empty():
        return pl.DataFrame()

    oi_col = "open_interest" if "open_interest" in df.columns else "oi"
    sym_col = "symbol" if "symbol" in df.columns else "underlying"

    return df.select(
        pl.col(sym_col).cast(pl.String).str.to_uppercase().alias("underlying"),
        pl.col("_expiry").alias("expiry"),
        expr_rupees_to_paise("strike").alias("strike_paise"),
        pl.when(pl.col("option_type").cast(pl.String).str.to_uppercase() == "CE")
        .then(pl.lit(1, dtype=pl.Int8))
        .otherwise(pl.lit(-1, dtype=pl.Int8))
        .alias("option_type"),
        pl.lit("1m").alias("timeframe"),
        pl.col("ts_utc_us"),
        expr_rupees_to_paise("open").alias("open_paise"),
        expr_rupees_to_paise("high").alias("high_paise"),
        expr_rupees_to_paise("low").alias("low_paise"),
        expr_rupees_to_paise("close").alias("close_paise"),
        pl.col("volume").cast(pl.Float64).fill_nan(0.0).fill_null(0.0).round(0).cast(pl.Int64).alias("volume"),
        pl.col(oi_col).cast(pl.Float64).fill_nan(-1.0).fill_null(-1.0).round(0).cast(pl.Int64).alias("oi"),
        pl.lit(-1, dtype=pl.Int32).alias("iv_bps"),
        pl.lit(-1, dtype=pl.Int64).alias("spot_paise"),
        pl.lit("hf_trademarkk").alias("source"),
    )


def _list_repo_parquets(api: HfApi, repo_id: str, prefix: str) -> list[str]:
    files = api.list_repo_files(repo_id=repo_id, repo_type="dataset")
    return sorted(f for f in files if f.startswith(prefix) and f.endswith(".parquet"))


def _pavan_ts_expr(parquet_path: Path) -> str:
    con = duckdb.connect(":memory:")
    try:
        col_type = con.sql(f"DESCRIBE SELECT timestamp FROM read_parquet('{parquet_path.as_posix()}')").fetchall()[0][1]
    finally:
        con.close()
    if "VARCHAR" in col_type.upper():
        return "EPOCH_US(TRY_CAST(SUBSTR(timestamp, 1, 10) AS TIMESTAMP) AT TIME ZONE 'Asia/Kolkata')"
    return "EPOCH_US(timestamp::TIMESTAMPTZ)"


def _pavan_select_sql(parquet_path: Path, ts_expr: str, underlying: str, timeframe: str, year: int, cutoff_us: int) -> str:
    tf_expr = "CASE WHEN CONTAINS(granularity, '1d') THEN '1d' ELSE '1m' END"
    return f"""
        SELECT
            UPPER(underlying)::VARCHAR AS underlying,
            CAST(SUBSTR(expiry, 1, 10) AS DATE) AS expiry,
            CAST(ROUND(strike * 100.0) AS BIGINT) AS strike_paise,
            CASE WHEN UPPER(option_type) = 'CE' THEN 1::TINYINT ELSE (-1)::TINYINT END AS option_type,
            {tf_expr}::VARCHAR AS timeframe,
            ({ts_expr})::BIGINT AS ts_utc_us,
            CAST(ROUND(open * 100.0) AS BIGINT) AS open_paise,
            CAST(ROUND(high * 100.0) AS BIGINT) AS high_paise,
            CAST(ROUND(low * 100.0) AS BIGINT) AS low_paise,
            CAST(ROUND(close * 100.0) AS BIGINT) AS close_paise,
            COALESCE(CAST(ROUND(volume) AS BIGINT), 0::BIGINT) AS volume,
            COALESCE(CAST(ROUND(oi) AS BIGINT), (-1)::BIGINT) AS oi,
            (-1)::INTEGER AS iv_bps,
            (-1)::BIGINT AS spot_paise,
            'hf_pavan'::VARCHAR AS source
        FROM read_parquet('{parquet_path.as_posix()}')
        WHERE UPPER(underlying) = '{underlying}'
          AND ({tf_expr}) = '{timeframe}'
          AND YEAR(to_timestamp(({ts_expr}) / 1000000.0) AT TIME ZONE 'Asia/Kolkata') = {year}
          AND ({ts_expr}) >= {cutoff_us}
          AND isfinite(open) AND isfinite(high) AND isfinite(low) AND isfinite(close) AND isfinite(strike)
    """


def _ingest_pavan_file_streaming(
    vault: ParquetVault, parquet_path: Path, cutoff_date: date
) -> tuple[int, int]:
    cutoff_us = date_to_utc_us(cutoff_date)
    ts_expr = _pavan_ts_expr(parquet_path)
    tf_expr = "CASE WHEN CONTAINS(granularity, '1d') THEN '1d' ELSE '1m' END"
    con = duckdb.connect(":memory:")
    con.execute("SET memory_limit='4GB'; SET threads=4;")
    try:
        parts = con.sql(f"""
            SELECT DISTINCT
                UPPER(underlying)::VARCHAR AS underlying,
                {tf_expr} AS timeframe,
                YEAR(to_timestamp(({ts_expr}) / 1000000.0) AT TIME ZONE 'Asia/Kolkata')::INT AS yr
            FROM read_parquet('{parquet_path.as_posix()}')
            WHERE ({ts_expr}) >= {cutoff_us}
        """).fetchall()
    finally:
        con.close()

    total_rows = 0
    files_written = 0
    for underlying, timeframe, yr in parts:
        sql = _pavan_select_sql(parquet_path, ts_expr, str(underlying), str(timeframe), int(yr), cutoff_us)
        rows = vault.upsert_options_from_sql(sql, str(underlying), str(timeframe), int(yr))
        total_rows += rows
        if rows > 0:
            files_written += 1
    return total_rows, files_written


def _ingest_trademarkk_options_glob_streaming(
    vault: ParquetVault, glob_pattern: str, underlying: str, year: int, cutoff_date: date
) -> int:
    cutoff_us = date_to_utc_us(cutoff_date)
    sql = f"""
        SELECT
            UPPER(symbol)::VARCHAR AS underlying,
            CAST(SUBSTR(CAST(expiry AS VARCHAR), 1, 10) AS DATE) AS expiry,
            CAST(ROUND(strike * 100.0) AS BIGINT) AS strike_paise,
            CASE WHEN UPPER(option_type) = 'CE' THEN 1::TINYINT ELSE (-1)::TINYINT END AS option_type,
            '1m'::VARCHAR AS timeframe,
            EPOCH_US(timestamp::TIMESTAMPTZ)::BIGINT AS ts_utc_us,
            CAST(ROUND(open * 100.0) AS BIGINT) AS open_paise,
            CAST(ROUND(high * 100.0) AS BIGINT) AS high_paise,
            CAST(ROUND(low * 100.0) AS BIGINT) AS low_paise,
            CAST(ROUND(close * 100.0) AS BIGINT) AS close_paise,
            COALESCE(CAST(ROUND(volume) AS BIGINT), 0::BIGINT) AS volume,
            COALESCE(CAST(ROUND(open_interest) AS BIGINT), (-1)::BIGINT) AS oi,
            (-1)::INTEGER AS iv_bps,
            (-1)::BIGINT AS spot_paise,
            'hf_trademarkk'::VARCHAR AS source
        FROM read_parquet('{glob_pattern}', union_by_name=true)
        WHERE EPOCH_US(timestamp::TIMESTAMPTZ) >= {cutoff_us}
          AND YEAR(to_timestamp(EPOCH_US(timestamp::TIMESTAMPTZ) / 1000000.0) AT TIME ZONE 'Asia/Kolkata') = {year}
          AND isfinite(open) AND isfinite(high) AND isfinite(low) AND isfinite(close) AND isfinite(strike)
    """
    return vault.upsert_options_from_sql(sql, underlying, "1m", year)


def _ingest_trademarkk_index_streaming(
    vault: ParquetVault, parquet_path: Path, symbol: str, cutoff_date: date
) -> tuple[int, int]:
    cutoff_us = date_to_utc_us(cutoff_date)
    exch, seg = UNDERLYING_EXCHANGE.get(symbol.upper(), ("NSE", "NSE_INDEX"))
    bucket = "A-C" if symbol[0].upper() <= "C" else ("L-N" if "L" <= symbol[0].upper() <= "N" else "S-T")
    con = duckdb.connect(":memory:")
    try:
        years = [
            int(r[0])
            for r in con.sql(f"""
                SELECT DISTINCT YEAR(to_timestamp(EPOCH_US(timestamp::TIMESTAMPTZ) / 1000000.0) AT TIME ZONE 'Asia/Kolkata')
                FROM read_parquet('{parquet_path.as_posix()}')
                WHERE EPOCH_US(timestamp::TIMESTAMPTZ) >= {cutoff_us}
            """).fetchall()
        ]
    finally:
        con.close()

    total_rows = 0
    files_written = 0
    for yr in years:
        sql = f"""
            SELECT
                '{symbol.upper()}'::VARCHAR AS symbol,
                '{exch}'::VARCHAR AS exchange,
                '{seg}'::VARCHAR AS segment,
                '1m'::VARCHAR AS timeframe,
                EPOCH_US(timestamp::TIMESTAMPTZ)::BIGINT AS ts_utc_us,
                CAST(ROUND(open * 100.0) AS BIGINT) AS open_paise,
                CAST(ROUND(high * 100.0) AS BIGINT) AS high_paise,
                CAST(ROUND(low * 100.0) AS BIGINT) AS low_paise,
                CAST(ROUND(close * 100.0) AS BIGINT) AS close_paise,
                COALESCE(volume, 0::BIGINT)::BIGINT AS volume,
                0::BIGINT AS oi,
                false::BOOLEAN AS is_adjusted,
                'hf_trademarkk'::VARCHAR AS source
            FROM read_parquet('{parquet_path.as_posix()}')
            WHERE EPOCH_US(timestamp::TIMESTAMPTZ) >= {cutoff_us}
              AND YEAR(to_timestamp(EPOCH_US(timestamp::TIMESTAMPTZ) / 1000000.0) AT TIME ZONE 'Asia/Kolkata') = {yr}
              AND isfinite(open) AND isfinite(high) AND isfinite(low) AND isfinite(close)
        """
        rows = vault.upsert_underlying_from_sql(sql, seg, "1m", yr, bucket)
        total_rows += rows
        if rows > 0:
            files_written += 1
    return total_rows, files_written


def seed_hf_options(
    vault: ParquetVault,
    checkpoint_path: Path,
    cutoff_date: date,
    underlyings: tuple[str, ...] = ("NIFTY", "BANKNIFTY", "SENSEX"),
    include_daily_bhavcopy: bool = True,
) -> SeedStats:
    """Seed last 2Y of Index Spot + Index Options via DuckDB out-of-core streaming."""
    stats = SeedStats()
    ckpt = SeedCheckpoints(checkpoint_path)
    api = HfApi()
    years_needed = set(range(cutoff_date.year, date.today().year + 1))
    tmp_dir = vault.vault_dir.parent / ".tmp_hf" / "options"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    try:
        # 1. Pavan2pk/nse-options-intraday
        pavan_files = _list_repo_parquets(api, HF_PAVAN_REPO, "upstox_intraday/")
        if include_daily_bhavcopy:
            pavan_files.extend(_list_repo_parquets(api, HF_PAVAN_REPO, "historical_daily/"))

        for fpath in pavan_files:
            parts = fpath.split("/")
            if len(parts) < 3 or parts[1] not in underlyings:
                continue
            stem = Path(fpath).stem
            try:
                file_year = int(stem.split("_")[-1])
            except ValueError:
                continue
            if fpath.startswith("upstox_intraday/") and file_year not in years_needed:
                continue

            key = f"hf_pavan:{fpath}:{cutoff_date.isoformat() if fpath.startswith('upstox_intraday/') else 'daily'}"
            if ckpt.is_done(key):
                stats.shards_skipped += 1
                continue

            local_p = Path(
                hf_hub_download(
                    repo_id=HF_PAVAN_REPO,
                    filename=fpath,
                    repo_type="dataset",
                    local_dir=str(tmp_dir / "pavan"),
                )
            )
            eff_cutoff = cutoff_date if fpath.startswith("upstox_intraday/") else date(2000, 1, 1)
            rows, fw = _ingest_pavan_file_streaming(vault, local_p, eff_cutoff)
            stats.rows_written += rows
            stats.files_written += fw
            stats.shards_processed += 1
            ckpt.mark_done(key, {"rows": rows})
            local_p.unlink(missing_ok=True)
            print(f"[hf_options:pavan] {fpath}: {rows:,} partition rows", flush=True)

        # 2. thetrademarkk/india-index-options-1m (Index 1m spot + Options with real OI)
        tm_index_files = _list_repo_parquets(api, HF_TRADEMARKK_REPO, "index/")
        for fpath in tm_index_files:
            sym = Path(fpath).stem.upper()
            if sym not in underlyings:
                continue
            key = f"hf_trademarkk:{fpath}:{cutoff_date.isoformat()}"
            if ckpt.is_done(key):
                stats.shards_skipped += 1
                continue
            local_p = Path(
                hf_hub_download(
                    repo_id=HF_TRADEMARKK_REPO,
                    filename=fpath,
                    repo_type="dataset",
                    local_dir=str(tmp_dir / "trademarkk"),
                )
            )
            rows, fw = _ingest_trademarkk_index_streaming(vault, local_p, sym, cutoff_date)
            stats.rows_written += rows
            stats.files_written += fw
            stats.shards_processed += 1
            ckpt.mark_done(key, {"rows": rows})
            local_p.unlink(missing_ok=True)
            print(f"[hf_options:trademarkk-idx] {fpath}: {rows:,} rows", flush=True)

        tm_opt_files = _list_repo_parquets(api, HF_TRADEMARKK_REPO, "options/")
        by_year_files: dict[tuple[str, int], list[str]] = {}
        for fpath in tm_opt_files:
            parts = fpath.split("/")
            if len(parts) < 3 or parts[1] not in underlyings:
                continue
            expiry_str = Path(fpath).stem
            try:
                exp_date = date.fromisoformat(expiry_str)
            except ValueError:
                continue
            if exp_date < cutoff_date:
                continue
            by_year_files.setdefault((parts[1], exp_date.year), []).append(fpath)

        for (underlying, year), files in sorted(by_year_files.items()):
            batch_key = f"hf_trademarkk:options/{underlying}/{year}:{cutoff_date.isoformat()}"
            if ckpt.is_done(batch_key):
                stats.shards_skipped += 1
                continue
            batch_dir = tmp_dir / "tm_batch" / underlying / str(year)
            batch_dir.mkdir(parents=True, exist_ok=True)
            downloaded: list[Path] = []
            for fpath in files:
                local_p = Path(
                    hf_hub_download(
                        repo_id=HF_TRADEMARKK_REPO,
                        filename=fpath,
                        repo_type="dataset",
                        local_dir=str(batch_dir),
                    )
                )
                downloaded.append(local_p)
            glob_pat = (batch_dir / "options" / underlying / "*.parquet").as_posix()
            rows = _ingest_trademarkk_options_glob_streaming(vault, glob_pat, underlying, year, cutoff_date)
            stats.rows_written += rows
            if rows > 0:
                stats.files_written += 1
            shutil.rmtree(batch_dir, ignore_errors=True)
            stats.shards_processed += 1
            ckpt.mark_done(batch_key, {"files": len(files), "rows": rows})
            print(f"[hf_options:trademarkk] {underlying} {year} ({len(files)} expiries): {rows:,} merged rows", flush=True)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    return stats
