from datetime import date, datetime, timezone
import polars as pl

from app.adapters.storage.parquet_vault import ParquetVault
from app.adapters.datasets.hf_equities import normalize_hf_equities_df


def test_normalize_hf_equities_filters_cutoff_and_splits_segments(tmp_path):
    raw = pl.DataFrame({
        "symbol": ["RELIANCE", "RELIANCE", "NIFTY", "NIFTY BANK"],
        "timestamp": [
            datetime(2023, 1, 2, 3, 45, tzinfo=timezone.utc),
            datetime(2025, 2, 3, 3, 45, tzinfo=timezone.utc),
            datetime(2025, 2, 3, 3, 45, tzinfo=timezone.utc),
            datetime(2025, 2, 3, 3, 46, tzinfo=timezone.utc),
        ],
        "open": [2500.0, 1250.55, 23400.1, 49500.25],
        "high": [2510.0, 1255.0, 23450.0, 49550.0],
        "low": [2490.0, 1249.0, 23380.0, 49480.0],
        "close": [2505.0, 1252.10, 23420.5, 49510.75],
        "volume": [10000, 25000, 0, 0],
        "oi": [0, 0, 0, 0],
    })

    index_symbols = {"NIFTY", "NIFTY BANK"}
    out = normalize_hf_equities_df(
        raw,
        index_symbols=index_symbols,
        cutoff_date=date(2024, 11, 28),
        timeframe="1m",
    )

    assert out.height == 3
    assert set(out["symbol"].to_list()) == {"RELIANCE", "NIFTY", "NIFTY BANK"}
    rel = out.filter(pl.col("symbol") == "RELIANCE").row(0, named=True)
    assert rel["segment"] == "NSE_EQ"
    assert rel["open_paise"] == 125055
    assert rel["close_paise"] == 125210
    assert rel["is_adjusted"] is True
    nifty = out.filter(pl.col("symbol") == "NIFTY").row(0, named=True)
    assert nifty["segment"] == "NSE_INDEX"

    vault = ParquetVault(tmp_path)
    written = vault.write_underlying_batch(out)
    assert len(written) == 2
