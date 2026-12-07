from datetime import date, datetime, timezone
import polars as pl

from app.adapters.storage.parquet_vault import ParquetVault
from app.adapters.storage.duckdb_query import VaultQueryService


def test_duckdb_resamples_5m_candles_and_queries_option_chain(tmp_path):
    vault = ParquetVault(tmp_path)
    base_ts = int(datetime(2025, 2, 3, 3, 45, 0, tzinfo=timezone.utc).timestamp() * 1_000_000)

    bars = []
    for i in range(5):
        bars.append({
            "symbol": "NIFTY",
            "exchange": "NSE",
            "segment": "NSE_INDEX",
            "timeframe": "1m",
            "ts_utc_us": base_ts + i * 60_000_000,
            "open_paise": 2340000 + i * 100,
            "high_paise": 2340500 + i * 100,
            "low_paise": 2339500,
            "close_paise": 2340200 + i * 100,
            "volume": 100,
            "oi": 0,
            "is_adjusted": True,
            "source": "hf_parth",
        })
    vault.write_underlying_batch(pl.DataFrame(bars))

    opt_bars = pl.DataFrame({
        "underlying": ["NIFTY", "NIFTY"],
        "expiry": [date(2025, 2, 6), date(2025, 2, 6)],
        "strike_paise": [2340000, 2340000],
        "option_type": pl.Series([1, -1], dtype=pl.Int8),
        "timeframe": ["1m", "1m"],
        "ts_utc_us": [base_ts, base_ts],
        "open_paise": [14000, 13000],
        "high_paise": [14500, 13200],
        "low_paise": [13800, 12800],
        "close_paise": [14200, 12900],
        "volume": [1000, 1200],
        "oi": [500000, 600000],
        "iv_bps": [-1, -1],
        "spot_paise": [2340200, 2340200],
        "source": ["hf_trademarkk", "hf_trademarkk"],
    })
    vault.upsert_options_partition(opt_bars, underlying="NIFTY", timeframe="1m", year=2025)

    q = VaultQueryService(tmp_path)
    resampled = q.get_underlying_candles("NIFTY", timeframe="5m", start_utc_us=base_ts, end_utc_us=base_ts + 300_000_000)
    assert resampled.height == 1
    row = resampled.row(0, named=True)
    assert row["open_paise"] == 2340000
    assert row["high_paise"] == 2340900
    assert row["low_paise"] == 2339500
    assert row["close_paise"] == 2340600
    assert row["volume"] == 500

    chain = q.get_option_chain_slice("NIFTY", ts_utc_us=base_ts)
    assert chain.height == 2

    exps = q.list_option_expiries("NIFTY")
    assert len(exps) == 1 and exps[0]["expiry"] == "2025-02-06"

    hist_view = q.get_historical_option_chain_view("NIFTY", expiry="2025-02-06", at_ist="2025-02-03T09:15")
    assert hist_view["atm_strike"] == 23400
    assert hist_view["pcr"] == 1.2
    assert len(hist_view["chain"]) == 1
    assert hist_view["chain"][0]["ce"]["ltp"] == 142.0
    assert hist_view["chain"][0]["pe"]["ltp"] == 129.0

    opt_candles = q.get_option_contract_candles("NIFTY", expiry="2025-02-06", strike_paise=2340000, option_type=1, timeframe="5m")
    assert opt_candles.height == 1
    assert opt_candles.row(0, named=True)["close_paise"] == 14200
