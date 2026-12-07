from datetime import date, datetime, timedelta, timezone
from fastapi.testclient import TestClient
import httpx
import polars as pl

from app.core.config import Settings
from app.adapters.storage.parquet_vault import ParquetVault
from app.main import create_app


def test_watchlists_and_incremental_historical_plus_intraday_sync(tmp_path):
    settings = Settings(data_root=tmp_path)
    settings.ensure_data_dirs()
    vault = ParquetVault(settings.vault_dir)

    # Seed existing Vault bar up to 2026-11-26 10:00 UTC (15:30 IST)
    ts_prev = int(datetime(2026, 11, 26, 10, 0, tzinfo=timezone.utc).timestamp() * 1_000_000)
    vault.write_underlying_batch(
        pl.DataFrame(
            [
                {
                    "symbol": "NIFTY",
                    "exchange": "NSE",
                    "segment": "NSE_INDEX",
                    "timeframe": "1m",
                    "ts_utc_us": ts_prev,
                    "open_paise": 2550000,
                    "high_paise": 2552000,
                    "low_paise": 2549000,
                    "close_paise": 2551000,
                    "volume": 0,
                    "oi": 0,
                    "is_adjusted": False,
                    "source": "hf_parth",
                }
            ]
        )
    )

    seen_urls: list[str] = []

    def mock_upstox(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen_urls.append(url)
        if "/v3/historical-candle/intraday/" in url:
            return httpx.Response(
                200,
                json={
                    "status": "success",
                    "data": {
                        "candles": [
                            ["2026-11-28T09:15:00+05:30", 25600.0, 25620.0, 25595.0, 25615.0, 100, 0]
                        ]
                    },
                },
            )
        if "/v3/historical-candle/" in url:
            return httpx.Response(
                200,
                json={
                    "status": "success",
                    "data": {
                        "candles": [
                            ["2026-11-27T15:25:00+05:30", 25580.0, 25605.0, 25575.0, 25600.0, 0, 0]
                        ]
                    },
                },
            )
        return httpx.Response(404)

    app = create_app(settings)
    upx_adapter = app.state.registry.get("upstox_v3")
    upx_adapter._client = httpx.AsyncClient(transport=httpx.MockTransport(mock_upstox))
    client = TestClient(app)

    # Toggle upstox_v3 active data broker & test Watchlists CRUD
    client.post("/api/v1/brokers/upstox_v3/toggle", json={"role": "data", "active": True})
    wls = client.get("/api/v1/watchlists").json()["watchlists"]
    assert len(wls) >= 2

    created = client.post(
        "/api/v1/watchlists",
        json={"name": "My Intraday Test", "items": [{"symbol": "NIFTY", "exchange": "NSE", "asset_class": "INDEX"}]},
    ).json()["watchlist"]
    assert created["name"] == "My Intraday Test"

    # Trigger incremental sync -> fetches ONLY from ~2026-11-25 (prev max - 1 day) + today's intraday!
    sync_res = client.post(
        "/api/v1/downloads/sync",
        json={"symbol": "NIFTY", "asset_class": "INDEX", "exchange": "NSE", "include_daily": False},
    )
    assert sync_res.status_code == 200
    assert sync_res.json()["synced"][0]["rows_merged"] == 2
    assert any("2026-11-25" in u for u in seen_urls)
    assert any("/v3/historical-candle/intraday/" in u for u in seen_urls)

    # Verify /market/candles returns all 3 merged bars and zero indicators when indicators=none
    mkt = client.get("/api/v1/market/candles", params={"symbol": "NIFTY", "timeframe": "1m", "indicators": "none"}).json()
    assert len(mkt["candles"]) == 3
    assert mkt["indicators"] == {}

    # Cleanup test watchlist
    del_res = client.delete(f"/api/v1/watchlists/{created['id']}")
    assert del_res.status_code == 200
