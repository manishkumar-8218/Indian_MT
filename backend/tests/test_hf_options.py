from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo
import polars as pl
import pyarrow as pa
import pyarrow.parquet as pq

from app.core.types import read_parquet_utc_safe
from app.adapters.datasets.hf_options import normalize_pavan_df, normalize_trademarkk_df

IST = ZoneInfo("Asia/Kolkata")


def test_normalize_pavan_handles_nan_oi_and_ist():
    raw = pl.DataFrame({
        "date": ["2025-01-16", "2025-01-16"],
        "timestamp": [datetime(2025, 1, 16, 9, 15), datetime(2025, 1, 16, 9, 16)],
        "underlying": ["NIFTY", "NIFTY"],
        "expiry": ["2025-01-16", "2025-01-16"],
        "strike": [23200.0, 23200.0],
        "option_type": ["CE", "PE"],
        "exercise_style": ["european", "european"],
        "open": [110.25, float("nan")],
        "high": [115.0, 90.0],
        "low": [108.0, 80.0],
        "close": [112.50, 85.0],
        "volume": [5000.0, 100.0],
        "oi": [float("nan"), float("nan")],
        "settle_price": [float("nan"), float("nan")],
        "source": ["upstox_expired", "upstox_expired"],
        "granularity": ["1min", "1min"],
    })
    out = normalize_pavan_df(raw, cutoff_date=date(2024, 11, 28))
    # second row has NaN open -> dropped safely
    assert out.height == 1
    row = out.row(0, named=True)
    assert row["strike_paise"] == 2320000
    assert row["option_type"] == 1
    assert row["open_paise"] == 11025
    assert row["oi"] == -1
    assert row["timeframe"] == "1m"


def test_normalize_trademarkk_handles_tz_aware_ist_and_real_oi():
    raw = pl.DataFrame({
        "timestamp": [datetime(2025, 1, 16, 9, 15, tzinfo=IST)],
        "open": [110.25],
        "high": [115.0],
        "low": [108.0],
        "close": [112.50],
        "volume": [5000],
        "open_interest": [345000],
        "trading_day": [date(2025, 1, 16)],
        "symbol": ["NIFTY"],
        "strike": [23200.0],
        "option_type": ["PE"],
        "expiry": [date(2025, 1, 16)],
    })
    out = normalize_trademarkk_df(raw, cutoff_date=date(2024, 11, 28))
    assert out.height == 1
    row = out.row(0, named=True)
    assert row["option_type"] == -1
    assert row["oi"] == 345000
    assert row["source"] == "hf_trademarkk"


def test_read_parquet_utc_safe_handles_plus_0530_arrow_tz(tmp_path):
    p = tmp_path / "tz0530.parquet"
    ts_utc = datetime(2025, 1, 16, 3, 45, tzinfo=timezone.utc)
    tbl = pa.table({
        "timestamp": pa.array([ts_utc], type=pa.timestamp("ns", tz="+05:30")),
        "open": pa.array([110.25], type=pa.float64()),
        "high": pa.array([115.0], type=pa.float64()),
        "low": pa.array([108.0], type=pa.float64()),
        "close": pa.array([112.5], type=pa.float64()),
        "volume": pa.array([5000], type=pa.int64()),
        "open_interest": pa.array([345000], type=pa.int64()),
        "symbol": pa.array(["NIFTY"]),
        "strike": pa.array([23200], type=pa.int32()),
        "option_type": pa.array(["CE"]),
        "expiry": pa.array(["2025-01-16"]),
    })
    pq.write_table(tbl, p)
    df = read_parquet_utc_safe(p)
    out = normalize_trademarkk_df(df, cutoff_date=date(2024, 11, 28))
    assert out.height == 1
    assert out.row(0, named=True)["ts_utc_us"] == int(ts_utc.timestamp() * 1_000_000)


def test_normalize_pavan_handles_daily_string_date_timestamp():
    raw = pl.DataFrame({
        "date": ["2026-01-01"],
        "timestamp": ["2026-01-01"],
        "underlying": ["NIFTY"],
        "expiry": ["2026-01-20"],
        "strike": [26950.0],
        "option_type": ["CE"],
        "exercise_style": ["european"],
        "open": [130.0],
        "high": [140.0],
        "low": [120.0],
        "close": [135.45],
        "volume": [0],
        "oi": [50000],
        "settle_price": [55.15],
        "source": ["nse_bhavcopy_udiff"],
        "granularity": ["1d"],
    })
    out = normalize_pavan_df(raw, cutoff_date=date(2000, 1, 1))
    assert out.height == 1
    row = out.row(0, named=True)
    assert row["timeframe"] == "1d"
    assert row["close_paise"] == 13545
    assert row["oi"] == 50000
