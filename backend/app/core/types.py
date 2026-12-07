from datetime import date, datetime, time, timezone
import math
from pathlib import Path
import polars as pl
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq


def to_paise(val: float | int | None) -> int | None:
    """Convert INR rupees to integer paise without float truncation drift."""
    if val is None:
        return None
    f = float(val)
    if math.isnan(f) or math.isinf(f):
        return None
    return int(round(f * 100.0))


def expr_rupees_to_paise(col: str) -> pl.Expr:
    """Vectorized Polars expression converting rupees to rounded Int64 paise."""
    return (pl.col(col).cast(pl.Float64) * 100.0).round(0).cast(pl.Int64)


def _parse_string_datetime(series: pl.Series) -> pl.Series:
    df_tmp = pl.DataFrame({"s": series.cast(pl.String)})
    parsed = df_tmp.select(
        pl.coalesce([
            pl.col("s").str.to_datetime("%Y-%m-%d %H:%M:%S%.f", strict=False),
            pl.col("s").str.to_datetime("%Y-%m-%d %H:%M:%S", strict=False),
            pl.col("s").str.to_datetime("%Y-%m-%dT%H:%M:%S%.f", strict=False),
            pl.col("s").str.to_datetime("%Y-%m-%dT%H:%M:%S", strict=False),
            pl.col("s").str.to_date("%Y-%m-%d", strict=False).cast(pl.Datetime("us")),
        ]).alias("dt")
    )
    return parsed["dt"]


def ist_naive_to_utc_us(series: pl.Series) -> pl.Series:
    """Convert naive IST, string date/datetime, or tz-aware IST Datetime Series into UTC us."""
    dtype = series.dtype
    if not isinstance(dtype, pl.Datetime):
        series = _parse_string_datetime(series)
        dtype = series.dtype
    if dtype.time_zone is None:
        return (
            series.dt.replace_time_zone("Asia/Kolkata")
            .dt.convert_time_zone("UTC")
            .dt.epoch("us")
        )
    return series.dt.convert_time_zone("UTC").dt.epoch("us")


def utc_dt_to_utc_us(series: pl.Series) -> pl.Series:
    """Convert naive UTC, string date/datetime, or tz-aware Datetime Series into UTC us."""
    dtype = series.dtype
    if not isinstance(dtype, pl.Datetime):
        series = _parse_string_datetime(series)
        dtype = series.dtype
    if dtype.time_zone is None:
        return series.dt.replace_time_zone("UTC").dt.epoch("us")
    return series.dt.convert_time_zone("UTC").dt.epoch("us")


def expr_to_utc_us(col: str, assumed_tz: str = "UTC") -> pl.Expr:
    """Polars expression normalizing a Datetime/String column into UTC epoch microseconds."""
    return pl.col(col).map_batches(
        lambda s: ist_naive_to_utc_us(s) if assumed_tz == "Asia/Kolkata" else utc_dt_to_utc_us(s),
        return_dtype=pl.Int64,
    )


def date_to_utc_us(d: date) -> int:
    """Start of calendar day in IST (00:00 IST) expressed in UTC microseconds."""
    # 00:00 IST = 18:30 UTC previous day; include full session day
    dt = datetime.combine(d, time(0, 0), tzinfo=timezone.utc)
    return int(dt.timestamp() * 1_000_000) - int(5.5 * 3600 * 1_000_000)


def read_parquet_utc_safe(path: Path | str, assumed_naive_tz: str = "Asia/Kolkata") -> pl.DataFrame:
    """Read Parquet via PyArrow and normalize any `+05:30` / tz-aware timestamp to UTC us before Polars."""
    tbl = pq.read_table(path)
    if "timestamp" in tbl.column_names:
        idx = tbl.schema.get_field_index("timestamp")
        ts_type = tbl.schema.field(idx).type
        if pa.types.is_timestamp(ts_type):
            col = tbl.column(idx)
            if ts_type.tz is None:
                col = pc.assume_timezone(col, assumed_naive_tz)
            col_utc = pc.cast(col, pa.timestamp("us", tz="UTC"))
            tbl = tbl.set_column(idx, "timestamp", col_utc)
    # Cast any large_string / null-only columns safely for Polars
    return pl.from_arrow(tbl)
