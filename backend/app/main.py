from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app.adapters.brokers.registry import BrokerRegistry
from app.adapters.openalgo_bridge import OpenAlgoBridge
from app.adapters.storage.duckdb_query import VaultQueryService
from app.adapters.storage.parquet_vault import ParquetVault
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.api.v1 import ai, auth, backtests, brokers, downloads, execution, market, openalgo, strategies, watchlists
from app.core.config import Settings, get_settings
from app.core.secrets import SecretVault
from app.engine.live_executor import LiveExecutor, RiskConfig
from app.services.backtest_svc import BacktestService
from app.services.ingestion_svc import IngestionService
from app.services.ws_hub import WebSocketHub


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()
    cfg.ensure_data_dirs()

    app = FastAPI(title="Indian MT Control Plane", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    state = SQLiteStateStore(cfg.state_dir / "indian_mt.db")
    registry = BrokerRegistry.default()
    secrets = SecretVault()
    vault = ParquetVault(cfg.vault_dir)
    query = VaultQueryService(cfg.vault_dir)
    ws_hub = WebSocketHub()

    # Seed default broker toggle profiles if not already created
    existing = {p["id"] for p in state.list_broker_profiles()}
    defaults = [
        ("upstox_v3", "upstox_v3", "Upstox v3 + Plus"),
        ("dhan_v2", "dhan_v2", "DhanHQ v2 (+ Rolling Options)"),
        ("angel_smartapi", "angel_smartapi", "Angel One SmartAPI"),
    ]
    for pid, prov, label in defaults:
        if pid not in existing:
            state.upsert_broker_profile(pid, prov, label)

    app.state.settings = cfg
    app.state.state = state
    app.state.registry = registry
    app.state.secrets = secrets
    app.state.vault = vault
    app.state.query = query
    app.state.ws_hub = ws_hub
    app.state.ingestion = IngestionService(
        registry=registry, secrets=secrets, state=state, vault=vault, ws_hub=ws_hub
    )
    app.state.backtester = BacktestService(query=query, state=state)
    app.state.executor = LiveExecutor(
        config=RiskConfig(), state=state, registry=registry, secrets=secrets
    )
    app.state.openalgo = OpenAlgoBridge(
        base_url=cfg.openalgo_url,
        ws_url=cfg.openalgo_ws_url,
        openalgo_dir=cfg.openalgo_dir,
        secrets=secrets,
    )

    @app.middleware("http")
    async def require_indian_mt_login(request, call_next):
        path = request.url.path
        if request.method == "OPTIONS" or not path.startswith("/api/v1/") or path.startswith("/api/v1/auth/"):
            return await call_next(request)
        from app.api.v1.auth import COOKIE_NAME, _token_hash
        token = request.cookies.get(COOKIE_NAME)
        if not token or not state.is_valid_app_session(_token_hash(token)):
            return JSONResponse({"detail": "Indian MT sign-in required"}, status_code=401)
        return await call_next(request)

    @app.middleware("http")
    async def add_security_headers(request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if request.url.scheme == "https":
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    for r in (
        auth.router,
        brokers.router,
        downloads.router,
        market.router,
        strategies.router,
        backtests.router,
        ai.router,
        execution.router,
        openalgo.router,
        watchlists.router,
    ):
        app.include_router(r, prefix="/api/v1")

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok", "vault_dir": str(cfg.vault_dir)}

    @app.websocket("/ws/stream")
    async def ws_stream(ws: WebSocket) -> None:
        from app.api.v1.auth import COOKIE_NAME, _token_hash
        token = ws.cookies.get(COOKIE_NAME)
        if not token or not state.is_valid_app_session(_token_hash(token)):
            await ws.close(code=4401)
            return
        await ws_hub.connect(ws)
        try:
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            await ws_hub.disconnect(ws)

    return app


app = create_app()
