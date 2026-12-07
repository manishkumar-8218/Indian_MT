import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.secrets import SecretVault
from app.main import create_app


def test_openalgo_bridge_lists_39_brokers_features_quotes_and_executes_audited(tmp_path, monkeypatch):
    mem_vault: dict[str, dict[str, str]] = {}

    def fake_save(self, profile_id, payload):
        mem_vault[profile_id] = dict(payload)

    def fake_get(self, profile_id):
        return mem_vault.get(profile_id, {})

    def fake_del(self, profile_id):
        mem_vault.pop(profile_id, None)

    monkeypatch.setattr(SecretVault, "save_credentials", fake_save)
    monkeypatch.setattr(SecretVault, "get_credentials", fake_get)
    monkeypatch.setattr(SecretVault, "delete_credentials", fake_del)

    calls: list[tuple[str, dict]] = []

    def mock_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/config/host":
            return httpx.Response(200, json={"host_server": "http://127.0.0.1:5000", "is_localhost": True})
        body = request.read().decode("utf-8")
        import json

        data = json.loads(body) if body else {}
        calls.append((request.url.path, data))
        if request.url.path == "/api/v1/ping":
            return httpx.Response(200, json={"status": "success", "data": {"broker": "upstox"}})
        if request.url.path == "/api/v1/analyzer":
            return httpx.Response(200, json={"status": "success", "data": {"analyze_mode": False}})
        if request.url.path == "/api/v1/funds":
            return httpx.Response(200, json={"status": "success", "data": {"availablecash": "125000.00"}})
        if request.url.path == "/api/v1/quotes":
            return httpx.Response(200, json={"status": "success", "data": {"ltp": 25144.3, "oi": 0}})
        if request.url.path == "/api/v1/analyzer/toggle":
            return httpx.Response(200, json={"status": "success", "data": {"analyze_mode": data.get("mode", True)}})
        if request.url.path == "/api/v1/placeorder":
            assert data["apikey"] == "oa_test_secret_123"
            return httpx.Response(200, json={"status": "success", "orderid": "UPX-990011"})
        if request.url.path == "/api/v1/cancelallorder":
            return httpx.Response(200, json={"status": "success", "message": "Canceled all orders"})
        return httpx.Response(404, json={"status": "error"})

    app = create_app(Settings(data_root=tmp_path))
    app.state.openalgo.transport = httpx.MockTransport(mock_handler)
    client = TestClient(app)

    brokers_res = client.get("/api/v1/oa/brokers").json()
    assert brokers_res["count"] >= 35
    assert any(b["id"] == "upstox" for b in brokers_res["brokers"])

    feat_res = client.get("/api/v1/oa/features").json()
    assert feat_res["count"] >= 30

    conn = client.post("/api/v1/oa/connect", json={"apikey": "oa_test_secret_123"}).json()
    assert conn["server_running"] is True
    assert conn["broker_connected"] is True
    assert conn["broker_name"] == "upstox"

    q = client.post("/api/v1/oa/v1/quotes", json={"symbol": "NIFTY", "exchange": "NSE_INDEX"})
    assert q.status_code == 200
    assert q.json()["data"]["ltp"] == 25144.3

    # Switch unified mode to SANDBOX_1CR with tight lot cap (max 2 lots * 25 = 50 qty)
    mode_res = client.post(
        "/api/v1/execution/mode",
        json={"mode": "SANDBOX_1CR", "max_lots_per_order": 2, "lot_size": 25},
    )
    assert mode_res.status_code == 200
    assert mode_res.json()["mode"] == "SANDBOX_1CR"

    # Risk Firewall blocks oversized OpenAlgo order before hitting OpenAlgo (:5000)
    oversize = client.post(
        "/api/v1/execution/order",
        json={"symbol": "SBIN-EQ", "exchange": "NSE", "side": "BUY", "quantity": 100, "order_type": "MARKET", "product": "MIS"},
    )
    assert oversize.status_code == 403
    assert "max_lots_per_order" in oversize.json()["detail"]

    # Order within Risk Firewall routes through OpenAlgo SANDBOX_1CR and logs to unified audit
    ord_res = client.post(
        "/api/v1/oa/execute/placeorder",
        json={"symbol": "SBIN-EQ", "exchange": "NSE", "action": "BUY", "quantity": 10, "pricetype": "MARKET", "product": "MIS"},
    )
    assert ord_res.status_code == 200
    assert ord_res.json()["orderid"] == "UPX-990011"

    # Switching to PAPER fills locally in unified audit without touching OpenAlgo
    client.post("/api/v1/execution/mode", json={"mode": "PAPER", "max_lots_per_order": 10, "lot_size": 25})
    paper_res = client.post(
        "/api/v1/execution/order",
        json={"symbol": "RELIANCE", "exchange": "NSE", "side": "BUY", "quantity": 5, "order_type": "MARKET", "product": "CNC"},
    )
    assert paper_res.status_code == 200
    assert paper_res.json()["status"] == "PAPER_FILLED"

    # Kill switch blocks new BUY orders cleanly and records audit
    ks = client.post("/api/v1/execution/kill-switch")
    assert ks.status_code == 200
    blocked = client.post("/api/v1/oa/execute/placeorder", json={"symbol": "SBIN-EQ", "exchange": "NSE", "action": "BUY", "quantity": 1})
    assert blocked.status_code == 403
    audit = client.get("/api/v1/execution/audit").json()["audit"]
    assert any(a["response"].get("status") == "REJECTED_RISK" for a in audit)
    assert any(a["response"].get("status") == "PAPER_FILLED" for a in audit)
