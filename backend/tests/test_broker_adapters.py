import asyncio
from datetime import date
import json
import httpx

from app.ports.broker_port import HistoricalDownloadRequest
from app.adapters.brokers.registry import BrokerRegistry
from app.adapters.brokers.upstox_v3.adapter import UpstoxV3Adapter
from app.adapters.brokers.dhan_v2.adapter import DhanV2Adapter
from app.adapters.brokers.angel_smartapi.adapter import AngelSmartAPIAdapter


def test_broker_registry_discovers_all_three_adapters():
    reg = BrokerRegistry.default()
    ids = set(reg.list_ids())
    assert {"upstox_v3", "dhan_v2", "angel_smartapi"}.issubset(ids)


def test_upstox_v3_historical_and_expired_normalization():
    def handler(request: httpx.Request) -> httpx.Response:
        if "/v3/historical-candle/" in str(request.url):
            assert request.headers["Authorization"] == "Bearer tok_upx"
            return httpx.Response(
                200,
                json={
                    "status": "success",
                    "data": {
                        "candles": [
                            ["2025-01-15T09:16:00+05:30", 1250.5, 1255.0, 1249.0, 1252.25, 4200, 0],
                            ["2025-01-15T09:15:00+05:30", 1248.0, 1251.0, 1247.5, 1250.5, 3100, 0],
                        ]
                    },
                },
            )
        if "/v2/expired-instruments/historical-candle/" in str(request.url):
            return httpx.Response(
                200,
                json={
                    "status": "success",
                    "data": {
                        "candles": [
                            ["2025-01-15T09:15:00+05:30", 110.25, 115.0, 108.5, 112.0, 8500, 0]
                        ]
                    },
                },
            )
        return httpx.Response(404)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = UpstoxV3Adapter(client=client)

    req_eq = HistoricalDownloadRequest(
        asset_class="EQ",
        symbol="RELIANCE",
        exchange="NSE",
        interval="1m",
        from_date=date(2025, 1, 15),
        to_date=date(2025, 1, 15),
        instrument_key="NSE_EQ|INE002A01018",
    )
    df_eq = asyncio.run(adapter.fetch_historical_underlying(req_eq, {"access_token": "tok_upx"}))
    assert df_eq.height == 2
    # Must be sorted chronologically ascending (09:15 before 09:16)!
    assert df_eq["open_paise"].to_list() == [124800, 125050]
    assert df_eq["source"].to_list() == ["upstox_v3", "upstox_v3"]

    req_opt = HistoricalDownloadRequest(
        asset_class="OPT",
        symbol="NIFTY",
        exchange="NFO",
        interval="1m",
        from_date=date(2025, 1, 15),
        to_date=date(2025, 1, 15),
        instrument_key="NSE_FO|53806|16-01-2025",
        expiry=date(2025, 1, 16),
        strike_paise=2320000,
        option_type="CE",
    )
    df_opt = asyncio.run(adapter.fetch_historical_options(req_opt, {"access_token": "tok_upx"}))
    assert df_opt.height == 1
    assert df_opt["close_paise"].to_list() == [11200]
    assert df_opt["option_type"].to_list() == [1]


def test_upstox_v3_resolves_index_and_equity_instrument_keys():
    import gzip

    sample_master = json.dumps(
        [{"segment": "NSE_EQ", "trading_symbol": "RELIANCE", "instrument_key": "NSE_EQ|INE002A01018"}]
    ).encode("utf-8")
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        if "complete.json.gz" in str(request.url):
            return httpx.Response(200, content=gzip.compress(sample_master))
        if "/v3/historical-candle/" in str(request.url):
            return httpx.Response(200, json={"status": "success", "data": {"candles": []}})
        return httpx.Response(404)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = UpstoxV3Adapter(client=client)

    asyncio.run(
        adapter.fetch_historical_underlying(
            HistoricalDownloadRequest(
                asset_class="INDEX",
                symbol="NIFTY",
                exchange="NSE",
                interval="5m",
                from_date=date(2025, 1, 15),
                to_date=date(2025, 1, 15),
            ),
            {"access_token": "tok_upx"},
        )
    )
    asyncio.run(
        adapter.fetch_historical_underlying(
            HistoricalDownloadRequest(
                asset_class="EQ",
                symbol="RELIANCE",
                exchange="NSE",
                interval="1d",
                from_date=date(2025, 1, 15),
                to_date=date(2025, 1, 15),
            ),
            {"access_token": "tok_upx"},
        )
    )
    assert any("NSE_INDEX%7CNifty%2050" in u for u in seen_urls)
    assert any("NSE_EQ%7CINE002A01018" in u for u in seen_urls)


def test_dhan_v2_rolling_options_extracts_iv_oi_spot():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["access-token"] == "jwt_dhan"
        body = json.loads(request.content.decode())
        assert body["strike"] == "ATM"
        return httpx.Response(
            200,
            json={
                "data": {
                    "ce": {
                        "timestamp": [1736912700],  # 2025-01-15 03:45:00 UTC (09:15 IST)
                        "open": [140.5],
                        "high": [145.0],
                        "low": [138.0],
                        "close": [142.25],
                        "volume": [12500],
                        "oi": [450000],
                        "iv": [14.25],
                        "spot": [23250.5],
                        "strike": [23250.0],
                    },
                    "pe": None,
                }
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = DhanV2Adapter(client=client)
    req = HistoricalDownloadRequest(
        asset_class="OPT",
        symbol="NIFTY",
        exchange="NFO",
        interval="1m",
        from_date=date(2025, 1, 15),
        to_date=date(2025, 1, 15),
        instrument_key="13",
        expiry=date(2025, 1, 16),
        option_type="CE",
        rolling_strike="ATM",
    )
    df = asyncio.run(adapter.fetch_historical_options(req, {"access_token": "jwt_dhan"}))
    assert df.height == 1
    row = df.row(0, named=True)
    assert row["oi"] == 450000
    assert row["iv_bps"] == 1425
    assert row["spot_paise"] == 2325050
    assert row["strike_paise"] == 2325000
    assert row["source"] == "dhan_rolling"


def test_angel_smartapi_historical_candle_normalization():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["X-PrivateKey"] == "angel_key"
        return httpx.Response(
            200,
            json={
                "status": True,
                "data": [
                    ["2025-01-15T09:15:00+05:30", 510.0, 515.25, 509.5, 512.75, 9800],
                ],
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = AngelSmartAPIAdapter(client=client)
    req = HistoricalDownloadRequest(
        asset_class="EQ",
        symbol="SBIN",
        exchange="NSE",
        interval="1m",
        from_date=date(2025, 1, 15),
        to_date=date(2025, 1, 15),
        instrument_key="3045",
    )
    df = asyncio.run(
        adapter.fetch_historical_underlying(req, {"access_token": "jwt_a", "api_key": "angel_key"})
    )
    assert df.height == 1
    assert df["close_paise"].to_list() == [51275]
    assert df["source"].to_list() == ["angel_v1"]
