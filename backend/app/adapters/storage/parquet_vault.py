import os
from pathlib import Path
from uuid import uuid4
import duckdb
import polars as pl

UNDERLYING_SCHEMA: dict[str, pl.DataType] = {
    "symbol": pl.String,
    "exchange": pl.String,
    "segment": pl.String,
    "timeframe": pl.String,
    "ts_utc_us": pl.Int64,
    "open_paise": pl.Int64,
    "high_paise": pl.Int64,
    "low_paise": pl.Int64,
    "close_paise": pl.Int64,
    "volume": pl.Int64,
    "oi": pl.Int64,
    "is_adjusted": pl.Boolean,
    "source": pl.String,
}

OPTIONS_SCHEMA: dict[str, pl.DataType] = {
    "underlying": pl.String,
    "expiry": pl.Date,
    "strike_paise": pl.Int64,
    "option_type": pl.Int8,
    "timeframe": pl.String,
    "ts_utc_us": pl.Int64,
    "open_paise": pl.Int64,
    "high_paise": pl.Int64,
    "low_paise": pl.Int64,
    "close_paise": pl.Int64,
    "volume": pl.Int64,
    "oi": pl.Int64,
    "iv_bps": pl.Int32,
    "spot_paise": pl.Int64,
    "source": pl.String,
}

FUTURES_SCHEMA: dict[str, pl.DataType] = {
    "underlying": pl.String,
    "expiry": pl.Date,
    "instrument_key": pl.String,
    "timeframe": pl.String,
    "ts_utc_us": pl.Int64,
    "open_paise": pl.Int64,
    "high_paise": pl.Int64,
    "low_paise": pl.Int64,
    "close_paise": pl.Int64,
    "volume": pl.Int64,
    "oi": pl.Int64,
    "source": pl.String,
}

SOURCE_PRIORITY = {
    "upstox_v3": 100,
    "upstox_expired": 95,
    "dhan_v2": 90,
    "dhan_rolling": 90,
    "angel_v1": 80,
    "hf_trademarkk": 60,
    "hf_pavan": 50,
    "hf_parth": 50,
}


def symbol_bucket(symbol: str) -> str:
    """Group symbols alphabetically into balanced partition buckets."""
    if not symbol:
        return "0-9"
    ch = symbol[0].upper()
    if "A" <= ch <= "C":
        return "A-C"
    if "D" <= ch <= "G":
        return "D-G"
    if "H" <= ch <= "K":
        return "H-K"
    if "L" <= ch <= "N":
        return "L-N"
    if "O" <= ch <= "R":
        return "O-R"
    if "S" <= ch <= "T":
        return "S-T"
    if "U" <= ch <= "Z":
        return "U-Z"
    return "0-9"


def _atomic_write_parquet(df: pl.DataFrame, target: Path) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.stem}.{uuid4().hex}.tmp.parquet")
    try:
        df.write_parquet(
            tmp,
            compression="zstd",
            compression_level=3,
            statistics=True,
        )
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
    return target


def _cast_to_schema(df: pl.DataFrame, schema: dict[str, pl.DataType]) -> pl.DataFrame:
    cols = [pl.col(c).cast(dt) for c, dt in schema.items()]
    return df.select(cols)


class ParquetVault:
    """Canonical Hive-partitioned ZSTD Parquet market data vault."""

    def __init__(self, vault_dir: Path) -> None:
        self.vault_dir = Path(vault_dir)
        self.underlying_dir = self.vault_dir / "bars_underlying"
        self.options_dir = self.vault_dir / "bars_options"
        self.futures_dir = self.vault_dir / "bars_futures"
        self.underlying_dir.mkdir(parents=True, exist_ok=True)
        self.options_dir.mkdir(parents=True, exist_ok=True)
        self.futures_dir.mkdir(parents=True, exist_ok=True)

    def write_futures_batch(self, df: pl.DataFrame) -> list[Path]:
        if df.is_empty():
            return []
        enriched = df.with_columns(
            pl.from_epoch(pl.col("ts_utc_us"), time_unit="us")
            .dt.convert_time_zone("Asia/Kolkata").dt.year().alias("_year")
        )
        written: list[Path] = []
        for (underlying, timeframe, year), part in enriched.group_by(
            ["underlying", "timeframe", "_year"], maintain_order=False
        ):
            target = self.futures_dir / f"underlying={underlying}" / f"timeframe={timeframe}" / f"year={year}" / "data.parquet"
            incoming = _cast_to_schema(part.drop("_year"), FUTURES_SCHEMA)
            if target.exists():
                existing = pl.read_parquet(target)
                combined = pl.concat([existing, incoming], how="vertical")
            else:
                combined = incoming
            combined = combined.sort(["expiry", "instrument_key", "ts_utc_us"]).unique(
                subset=["instrument_key", "ts_utc_us"], keep="last"
            ).sort(["expiry", "instrument_key", "ts_utc_us"])
            written.append(_atomic_write_parquet(combined, target))
        return written

    def underlying_partition_path(self, segment: str, timeframe: str, year: int, bucket: str) -> Path:
        return (
            self.underlying_dir
            / f"segment={segment}"
            / f"timeframe={timeframe}"
            / f"year={year}"
            / f"bucket={bucket}.parquet"
        )

    def options_partition_path(self, underlying: str, timeframe: str, year: int) -> Path:
        return (
            self.options_dir
            / f"underlying={underlying}"
            / f"timeframe={timeframe}"
            / f"year={year}"
            / "data.parquet"
        )

    def upsert_underlying_partition(
        self, df: pl.DataFrame, segment: str, timeframe: str, year: int, bucket: str
    ) -> Path:
        target = self.underlying_partition_path(segment, timeframe, year, bucket)
        incoming = _cast_to_schema(df, UNDERLYING_SCHEMA)
        if target.exists():
            existing = pl.read_parquet(target)
            combined = pl.concat([existing, incoming], how="vertical")
        else:
            combined = incoming

        combined = (
            combined.with_columns(
                pl.col("source").replace_strict(SOURCE_PRIORITY, default=10).alias("_prio"),
                (pl.col("oi") > 0).cast(pl.Int8).alias("_has_oi"),
            )
            .sort(["symbol", "ts_utc_us", "_has_oi", "_prio"], descending=[False, False, True, True])
            .unique(subset=["symbol", "ts_utc_us"], keep="first")
            .drop(["_prio", "_has_oi"])
            .sort(["symbol", "ts_utc_us"])
        )
        return _atomic_write_parquet(combined, target)

    def write_underlying_batch(self, df: pl.DataFrame) -> list[Path]:
        if df.is_empty():
            return []
        enriched = df.with_columns(
            pl.from_epoch(pl.col("ts_utc_us"), time_unit="us")
            .dt.convert_time_zone("Asia/Kolkata")
            .dt.year()
            .alias("_year"),
            pl.col("symbol").map_elements(symbol_bucket, return_dtype=pl.String).alias("_bucket"),
        )
        written: list[Path] = []
        for (segment, timeframe, year, bucket), part in enriched.group_by(
            ["segment", "timeframe", "_year", "_bucket"], maintain_order=False
        ):
            clean = part.drop(["_year", "_bucket"])
            written.append(
                self.upsert_underlying_partition(clean, str(segment), str(timeframe), int(year), str(bucket))
            )
        return written

    def upsert_options_partition(
        self, df: pl.DataFrame, underlying: str, timeframe: str, year: int
    ) -> Path:
        target = self.options_partition_path(underlying, timeframe, year)
        incoming = _cast_to_schema(df, OPTIONS_SCHEMA)
        if target.exists():
            existing = pl.read_parquet(target)
            combined = pl.concat([existing, incoming], how="vertical")
        else:
            combined = incoming

        combined = (
            combined.with_columns(
                pl.col("source").replace_strict(SOURCE_PRIORITY, default=10).alias("_prio"),
                (pl.col("oi") > 0).cast(pl.Int8).alias("_has_oi"),
            )
            .sort(
                ["underlying", "expiry", "strike_paise", "option_type", "ts_utc_us", "_has_oi", "_prio"],
                descending=[False, False, False, False, False, True, True],
            )
            .unique(
                subset=["underlying", "expiry", "strike_paise", "option_type", "ts_utc_us"],
                keep="first",
            )
            .drop(["_prio", "_has_oi"])
            .sort(["expiry", "strike_paise", "option_type", "ts_utc_us"])
        )
        return _atomic_write_parquet(combined, target)

    def _source_priority_sql(self, col: str = "source") -> str:
        cases = " ".join(f"WHEN '{k}' THEN {v}" for k, v in SOURCE_PRIORITY.items())
        return f"CASE {col} {cases} ELSE 10 END"

    def _open_duckdb(self, temp_dir: Path | None = None) -> duckdb.DuckDBPyConnection:
        con = duckdb.connect(":memory:")
        con.execute("SET memory_limit='4GB'; SET threads=4;")
        td = temp_dir or (self.vault_dir.parent / ".tmp_duckdb")
        td.mkdir(parents=True, exist_ok=True)
        con.execute(f"SET temp_directory='{td.as_posix()}';")
        return con

    def upsert_underlying_from_sql(
        self,
        incoming_select_sql: str,
        segment: str,
        timeframe: str,
        year: int,
        bucket: str,
        temp_dir: Path | None = None,
    ) -> int:
        """Out-of-core DuckDB streaming merge+dedup into canonical bars_underlying partition."""
        target = self.underlying_partition_path(segment, timeframe, year, bucket)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(f".{target.stem}.{uuid4().hex}.tmp.parquet")
        con = self._open_duckdb(temp_dir)
        prio_sql = self._source_priority_sql("source")
        try:
            if target.exists():
                src_sql = f"""
                    SELECT symbol, exchange, segment, timeframe, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, is_adjusted, source
                    FROM read_parquet('{target.as_posix()}')
                    UNION ALL
                    {incoming_select_sql}
                """
            else:
                src_sql = incoming_select_sql

            con.execute(f"""
                COPY (
                    SELECT symbol, exchange, segment, timeframe, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, is_adjusted, source
                    FROM ({src_sql})
                    QUALIFY ROW_NUMBER() OVER (
                        PARTITION BY symbol, ts_utc_us
                        ORDER BY (oi > 0) DESC, ({prio_sql}) DESC
                    ) = 1
                    ORDER BY symbol, ts_utc_us
                ) TO '{tmp.as_posix()}' (FORMAT PARQUET, COMPRESSION 'ZSTD', COMPRESSION_LEVEL 3, ROW_GROUP_SIZE 100000);
            """)
            row_count = int(con.sql(f"SELECT COUNT(*) FROM read_parquet('{tmp.as_posix()}')").fetchall()[0][0])
            if row_count > 0:
                os.replace(tmp, target)
            else:
                tmp.unlink(missing_ok=True)
            return row_count
        finally:
            con.close()
            if tmp.exists():
                tmp.unlink(missing_ok=True)

    def upsert_options_from_sql(
        self,
        incoming_select_sql: str,
        underlying: str,
        timeframe: str,
        year: int,
        temp_dir: Path | None = None,
    ) -> int:
        """Out-of-core DuckDB streaming merge+dedup into canonical bars_options partition."""
        target = self.options_partition_path(underlying, timeframe, year)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(f".{target.stem}.{uuid4().hex}.tmp.parquet")
        con = self._open_duckdb(temp_dir)
        prio_sql = self._source_priority_sql("source")
        try:
            if target.exists():
                src_sql = f"""
                    SELECT underlying, expiry, strike_paise, option_type, timeframe, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise, source
                    FROM read_parquet('{target.as_posix()}')
                    UNION ALL
                    {incoming_select_sql}
                """
            else:
                src_sql = incoming_select_sql

            con.execute(f"""
                COPY (
                    SELECT underlying, expiry, strike_paise, option_type, timeframe, ts_utc_us,
                           open_paise, high_paise, low_paise, close_paise, volume, oi, iv_bps, spot_paise, source
                    FROM ({src_sql})
                    QUALIFY ROW_NUMBER() OVER (
                        PARTITION BY underlying, expiry, strike_paise, option_type, ts_utc_us
                        ORDER BY (oi > 0) DESC, ({prio_sql}) DESC
                    ) = 1
                    ORDER BY expiry, strike_paise, option_type, ts_utc_us
                ) TO '{tmp.as_posix()}' (FORMAT PARQUET, COMPRESSION 'ZSTD', COMPRESSION_LEVEL 3, ROW_GROUP_SIZE 100000);
            """)
            row_count = int(con.sql(f"SELECT COUNT(*) FROM read_parquet('{tmp.as_posix()}')").fetchall()[0][0])
            if row_count > 0:
                os.replace(tmp, target)
            else:
                tmp.unlink(missing_ok=True)
            return row_count
        finally:
            con.close()
            if tmp.exists():
                tmp.unlink(missing_ok=True)

    def write_options_batch(self, df: pl.DataFrame) -> list[Path]:
        if df.is_empty():
            return []
        enriched = df.with_columns(
            pl.from_epoch(pl.col("ts_utc_us"), time_unit="us")
            .dt.convert_time_zone("Asia/Kolkata")
            .dt.year()
            .alias("_year"),
        )
        written: list[Path] = []
        for (underlying, timeframe, year), part in enriched.group_by(
            ["underlying", "timeframe", "_year"], maintain_order=False
        ):
            written.append(
                self.upsert_options_partition(
                    part.drop("_year"), str(underlying), str(timeframe), int(year)
                )
            )
        return written
