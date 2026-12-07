from datetime import date, datetime, timezone
from fastapi.testclient import TestClient
import polars as pl

from app.core.config import Settings
from app.adapters.storage.parquet_vault import ParquetVault
from app.main import create_app


def _seed_mini_vault(settings: Settings) -> None:
    vault = ParquetVault(settings.vault_dir)
    base_ts = int(datetime(2025, 1, 15, 3, 45, tzinfo=timezone.utc).timestamp() * 1_000_000)
    exp = date(2025, 1, 16)
    spot_rows = []
    opt_rows = []
    for m in range(10):
        ts = base_ts + m * 60_000_000
        spot_px = 2400000 + m * 2500
        spot_rows.append({
            "symbol": "NIFTY",
            "exchange": "NSE",
            "segment": "NSE_INDEX",
            "timeframe": "1m",
            "ts_utc_us": ts,
            "open_paise": spot_px,
            "high_paise": spot_px + 500,
            "low_paise": spot_px - 500,
            "close_paise": spot_px,
            "volume": 1000,
            "oi": 0,
            "is_adjusted": True,
            "source": "hf_parth",
        })
        for strike_rs in (24000, 24100):
            for opt_type, px in ((1, 12000 + m * 400), (-1, 11500 - m * 300)):
                opt_rows.append({
                    "underlying": "NIFTY",
                    "expiry": exp,
                    "strike_paise": strike_rs * 100,
                    "option_type": opt_type,
                    "timeframe": "1m",
                    "ts_utc_us": ts,
                    "open_paise": px,
                    "high_paise": px + 200,
                    "low_paise": max(100, px - 200),
                    "close_paise": px,
                    "volume": 5000,
                    "oi": 250000,
                    "iv_bps": -1,
                    "spot_paise": spot_px,
                    "source": "hf_trademarkk",
                })
    vault.write_underlying_batch(pl.DataFrame(spot_rows))
    vault.write_options_batch(pl.DataFrame(opt_rows).with_columns(pl.col("option_type").cast(pl.Int8)))


def test_api_brokers_charts_backtest_and_ai_bridge(tmp_path):
    settings = Settings(data_root=tmp_path)
    settings.ensure_data_dirs()
    _seed_mini_vault(settings)
    app = create_app(settings)
    client = TestClient(app)

    # 1. Brokers list & 1-click toggle
    r = client.get("/api/v1/brokers")
    assert r.status_code == 200
    brokers = {b["id"]: b for b in r.json()["brokers"]}
    assert {"upstox_v3", "dhan_v2", "angel_smartapi"}.issubset(brokers.keys())

    t_resp = client.post("/api/v1/brokers/dhan_v2/toggle", json={"role": "data", "active": True})
    assert t_resp.status_code == 200
    assert t_resp.json()["active_profile_id"] == "dhan_v2"

    # 2. Market candles + indicators
    c_resp = client.get("/api/v1/market/candles", params={"symbol": "NIFTY", "timeframe": "5m", "indicators": "sma:3,vwap"})
    assert c_resp.status_code == 200
    cdata = c_resp.json()
    assert len(cdata["candles"]) == 2
    assert "vwap" in cdata["indicators"]

    # 3. Run backtest against Parquet vault via API
    bt_req = {
        "start_date": "2025-01-15",
        "end_date": "2025-01-15",
        "strategy": {
            "id": "api_straddle",
            "name": "API 9:16 Straddle",
            "underlying": "NIFTY",
            "lot_size": 25,
            "strike_step": 50,
            "entry_time": "09:16",
            "exit_time": "09:23",
            "legs": [
                {"id": "ce", "side": "SELL", "option_type": "CE", "lots": 1, "strike_mode": "ATM_OFFSET", "strike_value": 0},
                {"id": "pe", "side": "SELL", "option_type": "PE", "lots": 1, "strike_mode": "ATM_OFFSET", "strike_value": 0},
            ],
        },
    }
    bt_resp = client.post("/api/v1/backtests/run", json=bt_req)
    assert bt_resp.status_code == 200
    bt_body = bt_resp.json()
    assert bt_body["metrics"]["total_trades"] == 2
    run_id = bt_body["run_id"]

    # Fetch persisted run
    get_run = client.get(f"/api/v1/backtests/{run_id}")
    assert get_run.status_code == 200
    assert get_run.json()["id"] == run_id

    # 4. AI Copilot Bridge queue
    ai_q = client.post("/api/v1/ai/jobs", json={"prompt": "Optimize straddle SL 15-35%"})
    assert ai_q.status_code == 200
    jid = ai_q.json()["job_id"]
    ai_done = client.post(f"/api/v1/ai/jobs/{jid}/complete", json={"run_id": run_id, "summary_md": "Best SL is 25%"})
    assert ai_done.status_code == 200
    jobs = client.get("/api/v1/ai/jobs").json()["jobs"]
    assert jobs[0]["status"] == "DONE"
    assert jobs[0]["run_id"] == run_id

    # 5. Execution Kill Switch
    ks = client.post("/api/v1/execution/kill-switch")
    assert ks.status_code == 200
    assert ks.json()["mode"] == "PAPER"
