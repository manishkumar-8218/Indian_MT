from datetime import date, datetime, timezone
import polars as pl
import pytest

from app.core.types import to_paise, ist_naive_to_utc_us, utc_dt_to_utc_us
from app.adapters.storage.parquet_vault import ParquetVault


def test_to_paise_avoids_float_truncation():
    assert to_paise(19.95) == 1995
    assert to_paise(24500.05) == 2450005
    assert to_paise(0.0) == 0
    assert to_paise(None) is None


def test_timestamp_normalization_ist_and_utc():
    # 09:15:00 IST == 03:45:00 UTC
    s_ist = pl.Series("ts", [datetime(2025, 1, 15, 9, 15, 0)])
    utc_us_from_ist = ist_naive_to_utc_us(s_ist).to_list()[0]
    expected = int(datetime(2025, 1, 15, 3, 45, 0, tzinfo=timezone.utc).timestamp() * 1_000_000)
    assert utc_us_from_ist == expected

    s_utc = pl.Series("ts", [datetime(2025, 1, 15, 3, 45, 0, tzinfo=timezone.utc)])
    assert utc_dt_to_utc_us(s_utc).to_list()[0] == expected


def test_options_partition_merge_prefers_valid_oi_and_leaves_no_tmp(tmp_path):
    vault = ParquetVault(tmp_path)
    ts1 = int(datetime(2025, 1, 15, 3, 45, 0, tzinfo=timezone.utc).timestamp() * 1_000_000)
    ts2 = ts1 + 60_000_000

    df_pavan = pl.DataFrame({
        "underlying": ["NIFTY", "NIFTY"],
        "expiry": [date(2025, 1, 16), date(2025, 1, 16)],
        "strike_paise": [2350000, 2350000],
        "option_type": pl.Series([1, 1], dtype=pl.Int8),
        "timeframe": ["1m", "1m"],
        "ts_utc_us": [ts1, ts2],
        "open_paise": [12000, 12100],
        "high_paise": [12500, 12300],
        "low_paise": [11800, 11900],
        "close_paise": [12100, 12000],
        "volume": [1000, 1100],
        "oi": [0, 0],
        "iv_bps": [-1, -1],
        "spot_paise": [-1, -1],
        "source": ["hf_pavan", "hf_pavan"],
    })

    df_tm = pl.DataFrame({
        "underlying": ["NIFTY"],
        "expiry": [date(2025, 1, 16)],
        "strike_paise": [2350000],
        "option_type": pl.Series([1], dtype=pl.Int8),
        "timeframe": ["1m"],
        "ts_utc_us": [ts1],
        "open_paise": [12000],
        "high_paise": [12500],
        "low_paise": [11800],
        "close_paise": [12100],
        "volume": [1000],
        "oi": [125000],
        "iv_bps": [-1],
        "spot_paise": [-1],
        "source": ["hf_trademarkk"],
    })

    out = vault.upsert_options_partition(df_pavan, underlying="NIFTY", timeframe="1m", year=2025)
    out = vault.upsert_options_partition(df_tm, underlying="NIFTY", timeframe="1m", year=2025)

    assert out.exists()
    assert not list(out.parent.glob("*.tmp.parquet"))
    merged = pl.read_parquet(out).sort("ts_utc_us")
    assert merged.height == 2
    assert merged["oi"].to_list() == [125000, 0]
    assert merged["source"].to_list() == ["hf_trademarkk", "hf_pavan"]


def test_duckdb_streaming_upsert_options_dedups_and_prefers_positive_oi(tmp_path):
    from app.adapters.datasets.hf_options import _ingest_pavan_file_streaming, _ingest_trademarkk_options_glob_streaming

    vault = ParquetVault(tmp_path)
    pavan_p = tmp_path / "pavan.parquet"
    tm_dir = tmp_path / "tm"
    tm_dir.mkdir()
    tm_p = tm_dir / "2025-01-16.parquet"

    pl.DataFrame({
        "date": ["2025-01-15", "2025-01-15"],
        "timestamp": [datetime(2025, 1, 15, 9, 15), datetime(2025, 1, 15, 9, 16)],
        "underlying": ["NIFTY", "NIFTY"],
        "expiry": ["2025-01-16", "2025-01-16"],
        "strike": [23500.0, 23500.0],
        "option_type": ["CE", "CE"],
        "exercise_style": ["european", "european"],
        "open": [120.0, 121.0],
        "high": [125.0, 123.0],
        "low": [118.0, 119.0],
        "close": [121.0, 120.0],
        "volume": [1000, 1100],
        "oi": [0, 0],
        "source": ["upstox_expired", "upstox_expired"],
        "granularity": ["1min", "1min"],
    }).write_parquet(pavan_p)

    pl.DataFrame({
        "timestamp": [datetime(2025, 1, 15, 9, 15)],
        "open": [120.0],
        "high": [125.0],
        "low": [118.0],
        "close": [121.0],
        "volume": [1000],
        "open_interest": [125000],
        "symbol": ["NIFTY"],
        "strike": [23500],
        "option_type": ["CE"],
        "expiry": ["2025-01-16"],
    }).write_parquet(tm_p)

    # Simulate Asia/Kolkata timestamps inside raw files cleanly
    import duckdb
    con = duckdb.connect(":memory:")
    con.execute(f"COPY (SELECT * REPLACE (timestamp AT TIME ZONE 'Asia/Kolkata' AS timestamp) FROM read_parquet('{pavan_p.as_posix()}')) TO '{pavan_p.as_posix()}' (FORMAT PARQUET)")
    con.execute(f"COPY (SELECT * REPLACE (timestamp AT TIME ZONE 'Asia/Kolkata' AS timestamp) FROM read_parquet('{tm_p.as_posix()}')) TO '{tm_p.as_posix()}' (FORMAT PARQUET)")
    con.close()

    rows_p, _ = _ingest_pavan_file_streaming(vault, pavan_p, date(2024, 11, 28))
    assert rows_p == 2
    rows_t = _ingest_trademarkk_options_glob_streaming(vault, (tm_dir / "*.parquet").as_posix(), "NIFTY", 2025, date(2024, 11, 28))
    assert rows_t == 2

    out = pl.read_parquet(vault.options_partition_path("NIFTY", "1m", 2025)).sort("ts_utc_us")
    assert out["oi"].to_list() == [125000, 0]
    assert out["source"].to_list() == ["hf_trademarkk", "hf_pavan"]
