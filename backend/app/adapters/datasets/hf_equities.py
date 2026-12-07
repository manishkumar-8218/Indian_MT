from dataclasses import dataclass
from datetime import date
import os
from pathlib import Path
import shutil
import duckdb
import polars as pl
from huggingface_hub import hf_hub_download

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from app.core.types import date_to_utc_us, expr_rupees_to_paise, expr_to_utc_us
from app.adapters.datasets.checkpoints import SeedCheckpoints
from app.adapters.storage.parquet_vault import ParquetVault

HF_EQUITIES_REPO = "xxparthparekhxx/indian-stock-market-minute-data"
MINUTE_SHARDS = [f"minute/train-{i:05d}.parquet" for i in range(10)]
METADATA_FILES = ["symbols.csv", "calendar.csv", "adjustments.csv"]

BUCKET_CASE_SQL = """
    CASE
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'A' AND 'C' THEN 'A-C'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'D' AND 'G' THEN 'D-G'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'H' AND 'K' THEN 'H-K'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'L' AND 'N' THEN 'L-N'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'O' AND 'R' THEN 'O-R'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'S' AND 'T' THEN 'S-T'
        WHEN UPPER(SUBSTR(symbol, 1, 1)) BETWEEN 'U' AND 'Z' THEN 'U-Z'
        ELSE '0-9'
    END
"""


@dataclass
class SeedStats:
    shards_processed: int = 0
    shards_skipped: int = 0
    rows_written: int = 0
    files_written: int = 0


def load_index_symbols_from_csv(symbols_csv: Path) -> set[str]:
    """Extract NSE index symbols from symbols.csv metadata."""
    if not symbols_csv.exists():
        return {"NIFTY", "NIFTY BANK", "INDIA VIX", "NIFTY FIN SERVICE", "NIFTY MIDCAP 50"}
    df = pl.read_csv(symbols_csv, ignore_errors=True)
    cols = {c.lower(): c for c in df.columns}
    sym_col = cols.get("symbol") or cols.get("trading_symbol")
    type_col = cols.get("type") or cols.get("instrument_type") or cols.get("segment")
    key_col = cols.get("instrument_key")
    if not sym_col:
        return {"NIFTY", "NIFTY BANK"}
    cond = pl.lit(False)
    if type_col:
        cond = cond | pl.col(type_col).cast(pl.String).str.to_uppercase().str.contains("INDEX")
    if key_col:
        cond = cond | pl.col(key_col).cast(pl.String).str.contains("NSE_INDEX")
    idx_df = df.filter(cond)
    return set(idx_df[sym_col].drop_nulls().cast(pl.String).to_list())


def normalize_hf_equities_df(
    raw: pl.DataFrame,
    index_symbols: set[str],
    cutoff_date: date,
    timeframe: str = "1m",
) -> pl.DataFrame:
    """Normalize small/in-memory xxparthparekhxx dataframe to canonical bars_underlying schema."""
    if raw.is_empty():
        return pl.DataFrame()

    cutoff_us = date_to_utc_us(cutoff_date)
    df = raw.with_columns(
        expr_to_utc_us("timestamp", assumed_tz="UTC").alias("ts_utc_us")
    ).filter(pl.col("ts_utc_us") >= cutoff_us)

    df = df.filter(
        pl.col("open").is_finite()
        & pl.col("high").is_finite()
        & pl.col("low").is_finite()
        & pl.col("close").is_finite()
    )
    if df.is_empty():
        return pl.DataFrame()

    return df.select(
        pl.col("symbol").cast(pl.String).alias("symbol"),
        pl.lit("NSE").alias("exchange"),
        pl.when(pl.col("symbol").is_in(list(index_symbols)))
        .then(pl.lit("NSE_INDEX"))
        .otherwise(pl.lit("NSE_EQ"))
        .alias("segment"),
        pl.lit(timeframe).alias("timeframe"),
        pl.col("ts_utc_us"),
        expr_rupees_to_paise("open").alias("open_paise"),
        expr_rupees_to_paise("high").alias("high_paise"),
        expr_rupees_to_paise("low").alias("low_paise"),
        expr_rupees_to_paise("close").alias("close_paise"),
        pl.col("volume").fill_null(0).cast(pl.Int64).alias("volume"),
        pl.col("oi").fill_null(0).cast(pl.Int64).alias("oi"),
        pl.lit(True).alias("is_adjusted"),
        pl.lit("hf_parth").alias("source"),
    )


def _ingest_equities_shard_streaming(
    vault: ParquetVault,
    shard_path: Path,
    index_symbols: set[str],
    cutoff_date: date,
    timeframe: str,
    stage_dir: Path,
) -> tuple[int, int]:
    """Use DuckDB out-of-core PARTITION_BY split then merge cleanly into ParquetVault."""
    cutoff_us = date_to_utc_us(cutoff_date)
    idx_list = ", ".join(f"'{s.replace(chr(39), chr(39)*2)}'" for s in sorted(index_symbols)) or "''"
    stage_dir.mkdir(parents=True, exist_ok=True)
    con = vault._open_duckdb()
    try:
        # 1. Single streaming scan filters cutoff & splits into staged (segment, yr, bucket) parquet files
        con.execute(f"""
            COPY (
                SELECT
                    symbol::VARCHAR AS symbol,
                    'NSE'::VARCHAR AS exchange,
                    CASE WHEN symbol IN ({idx_list}) THEN 'NSE_INDEX' ELSE 'NSE_EQ' END::VARCHAR AS segment,
                    '{timeframe}'::VARCHAR AS timeframe,
                    EPOCH_US(timestamp::TIMESTAMPTZ)::BIGINT AS ts_utc_us,
                    CAST(ROUND(open * 100.0) AS BIGINT) AS open_paise,
                    CAST(ROUND(high * 100.0) AS BIGINT) AS high_paise,
                    CAST(ROUND(low * 100.0) AS BIGINT) AS low_paise,
                    CAST(ROUND(close * 100.0) AS BIGINT) AS close_paise,
                    COALESCE(volume, 0::BIGINT)::BIGINT AS volume,
                    COALESCE(oi, 0::BIGINT)::BIGINT AS oi,
                    true::BOOLEAN AS is_adjusted,
                    'hf_parth'::VARCHAR AS source,
                    YEAR(to_timestamp(EPOCH_US(timestamp::TIMESTAMPTZ) / 1000000.0) AT TIME ZONE 'Asia/Kolkata')::INT AS yr,
                    ({BUCKET_CASE_SQL})::VARCHAR AS bucket
                FROM read_parquet('{shard_path.as_posix()}')
                WHERE EPOCH_US(timestamp::TIMESTAMPTZ) >= {cutoff_us}
                  AND isfinite(open) AND isfinite(high) AND isfinite(low) AND isfinite(close)
            ) TO '{stage_dir.as_posix()}' (FORMAT PARQUET, PARTITION_BY (segment, yr, bucket), COMPRESSION 'ZSTD', OVERWRITE_OR_IGNORE 1);
        """)
    finally:
        con.close()

    # 2. Merge each touched staged partition into canonical vault
    total_rows = 0
    files_written = 0
    for pq_file in sorted(stage_dir.rglob("*.parquet")):
        # path: stage_dir/segment=.../yr=.../bucket=.../data_0.parquet
        parts = {kv.split("=")[0]: kv.split("=")[1] for kv in pq_file.parts if "=" in kv}
        seg = parts["segment"]
        yr = int(parts["yr"])
        bucket = parts["bucket"]
        sql = f"""
            SELECT symbol, exchange, segment, timeframe, ts_utc_us,
                   open_paise, high_paise, low_paise, close_paise, volume, oi, is_adjusted, source
            FROM read_parquet('{pq_file.as_posix()}')
        """
        rows = vault.upsert_underlying_from_sql(sql, seg, timeframe, yr, bucket)
        total_rows += rows
        if rows > 0:
            files_written += 1
    shutil.rmtree(stage_dir, ignore_errors=True)
    return total_rows, files_written


def seed_hf_equities(
    vault: ParquetVault,
    masters_dir: Path,
    cutoff_date: date,
    checkpoint_path: Path,
    shards: list[str] | None = None,
    include_full_daily: bool = True,
) -> SeedStats:
    """Download each xxparthparekhxx shard to temp storage, DuckDB-filter to cutoff, normalize & delete raw shard."""
    stats = SeedStats()
    ckpt = SeedCheckpoints(checkpoint_path)
    meta_dir = masters_dir / "hf_parth"
    meta_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir = vault.vault_dir.parent / ".tmp_hf" / "parth"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    for fname in METADATA_FILES:
        local_p = Path(
            hf_hub_download(
                repo_id=HF_EQUITIES_REPO,
                filename=fname,
                repo_type="dataset",
                local_dir=str(meta_dir),
            )
        )
        assert local_p.exists()

    index_symbols = load_index_symbols_from_csv(meta_dir / "symbols.csv")

    try:
        # 1. Full daily history (126 MB -> 26 years of daily NSE bars)
        day_key = "hf_parth:day/train-00000.parquet"
        if not ckpt.is_done(day_key):
            day_path = Path(
                hf_hub_download(
                    repo_id=HF_EQUITIES_REPO,
                    filename="day/train-00000.parquet",
                    repo_type="dataset",
                    local_dir=str(tmp_dir),
                )
            )
            day_cutoff = date(1999, 1, 1) if include_full_daily else cutoff_date
            rows, fw = _ingest_equities_shard_streaming(
                vault, day_path, index_symbols, day_cutoff, "1d", tmp_dir / "stage_day"
            )
            stats.rows_written += rows
            stats.files_written += fw
            stats.shards_processed += 1
            ckpt.mark_done(day_key, {"rows": rows})
            day_path.unlink(missing_ok=True)
            print(f"[hf_equities] day/train-00000.parquet: {rows:,} rows -> {fw} partitions", flush=True)
        else:
            stats.shards_skipped += 1

        # 2. Minute shards (~1.3 GB raw each -> filtered to cutoff via DuckDB then deleted)
        target_shards = shards or MINUTE_SHARDS
        for shard in target_shards:
            key = f"hf_parth:{shard}:{cutoff_date.isoformat()}"
            if ckpt.is_done(key):
                stats.shards_skipped += 1
                continue
            local_shard = Path(
                hf_hub_download(
                    repo_id=HF_EQUITIES_REPO,
                    filename=shard,
                    repo_type="dataset",
                    local_dir=str(tmp_dir),
                )
            )
            rows, fw = _ingest_equities_shard_streaming(
                vault, local_shard, index_symbols, cutoff_date, "1m", tmp_dir / f"stage_{Path(shard).stem}"
            )
            stats.rows_written += rows
            stats.files_written += fw
            stats.shards_processed += 1
            ckpt.mark_done(key, {"rows": rows})
            local_shard.unlink(missing_ok=True)
            print(f"[hf_equities] {shard}: {rows:,} rows -> {fw} partitions", flush=True)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    return stats
