"""Bridge connecting Indian MT FastAPI control plane with local OpenAlgo (:5000 / WS :8765)."""

from dataclasses import dataclass
import json
from pathlib import Path
import socket
from typing import Any
from urllib.parse import urlparse
from uuid import uuid4

import httpx

from app.core.secrets import SecretVault

OPENALGO_SECRET_ID = "openalgo_local_api"

ALLOWED_READ_ENDPOINTS = {
    "ping",
    "quotes",
    "multiquotes",
    "depth",
    "history",
    "intervals",
    "search",
    "symbol",
    "expiry",
    "optionchain",
    "optiongreeks",
    "multioptiongreeks",
    "optionsymbol",
    "syntheticfuture",
    "orderbook",
    "tradebook",
    "positionbook",
    "openposition",
    "holdings",
    "funds",
    "margin",
    "gttorderbook",
    "orderstatus",
    "analyzer",
    "analyzer/toggle",
    "pnl/symbols",
    "charges",
}

ALLOWED_EXEC_ENDPOINTS = {
    "placeorder",
    "placesmartorder",
    "optionsorder",
    "optionsmultiorder",
    "basketorder",
    "splitorder",
    "placegttorder",
    "modifyorder",
    "modifygttorder",
    "cancelorder",
    "cancelgttorder",
    "cancelallorder",
    "closeposition",
}

DEFENSIVE_EXEC_ENDPOINTS = {"cancelorder", "cancelgttorder", "cancelallorder", "closeposition"}


OPENALGO_FEATURE_CATALOG: list[dict[str, str]] = [
    {"category": "Brokers & Session", "name": "Account Setup (First Time)", "route": "/setup", "desc": "Create local OpenAlgo operator account inside this app"},
    {"category": "Brokers & Session", "name": "Operator Sign-In & 2FA", "route": "/login", "desc": "Sign in to OpenAlgo session & manage TOTP 2FA"},
    {"category": "Brokers & Session", "name": "Select & Connect Broker (39 Plugins)", "route": "/broker", "desc": "Connect Upstox, Dhan, Angel, Zerodha, Fyers, Groww, Shoonya & 32 more"},
    {"category": "Brokers & Session", "name": "Broker API Credentials", "route": "/broker/config", "desc": "Save and rotate API keys/secrets per broker"},
    {"category": "Brokers & Session", "name": "Master Contract Manager", "route": "/master-contract", "desc": "Download daily NSE/BSE/NFO/BFO/MCX token contracts"},
    {"category": "Brokers & Session", "name": "API Key & Order Mode", "route": "/apikey", "desc": "Generate OpenAlgo API key and switch Auto vs Semi-Auto"},
    {"category": "Brokers & Session", "name": "Profile & Active Sessions", "route": "/profile", "desc": "Password, permissions, theme & session security controls"},
    {"category": "Brokers & Session", "name": "Symbol & Token Search", "route": "/search/token", "desc": "Search exchange symbols, lot sizes & token IDs"},
    {"category": "Trading & Execution", "name": "OpenAlgo Dashboard", "route": "/dashboard", "desc": "Live summary of funds, margin, contract status & session"},
    {"category": "Trading & Execution", "name": "Positions & Quick Exit", "route": "/positions", "desc": "OpenAlgo live net positions book & MTM square-off"},
    {"category": "Trading & Execution", "name": "OrderBook & Modify/Cancel", "route": "/orderbook", "desc": "Open, completed & rejected broker orders"},
    {"category": "Trading & Execution", "name": "TradeBook Execution Log", "route": "/tradebook", "desc": "Executed fills with average traded price"},
    {"category": "Trading & Execution", "name": "Demat Holdings", "route": "/holdings", "desc": "CNC equity holdings & unrealised PnL"},
    {"category": "Trading & Execution", "name": "Chart Trading Terminal", "route": "/trading", "desc": "Full OpenScript chart trading with 102 indicators & chart orders"},
    {"category": "Trading & Execution", "name": "Keyboard Scalping Terminal", "route": "/scalping", "desc": "Ultra-fast F&O index options scalper with SL/target hotkeys"},
    {"category": "Trading & Execution", "name": "Action Center (Semi-Auto)", "route": "/action-center", "desc": "Approve or reject queued strategy/webhook orders"},
    {"category": "Trading & Execution", "name": "PnL Tracker", "route": "/pnl-tracker", "desc": "Intraday MTM curve & strategy-level realized PnL"},
    {"category": "Trading & Execution", "name": "Sandbox (1Cr Paper Config)", "route": "/sandbox", "desc": "Configure ₹1 Cr paper capital, leverage, auto square-off & resets"},
    {"category": "Trading & Execution", "name": "Sandbox My PnL", "route": "/sandbox/mypnl", "desc": "Simulated positions, holdings, daily PnL & CSV exports"},
    {"category": "Trading & Execution", "name": "Sandbox Calculator", "route": "/sandbox/calculator", "desc": "Calculate brokerage & statutory fees before trading"},
    {"category": "Trading & Execution", "name": "Sandbox Commissions Ledger", "route": "/sandbox/commissions", "desc": "Audit STT, NSE fees, SEBI, GST & stamp duty per fill"},
    {"category": "Trading & Execution", "name": "Analyzer Request Logs", "route": "/analyzer", "desc": "Inspect simulated analyzer API requests & responses"},
    {"category": "Trading & Execution", "name": "Crypto Leverage Control", "route": "/leverage", "desc": "Configure leverage tiers when connected to crypto brokers"},
    {"category": "Options Analytics", "name": "Live Option Chain & Greeks", "route": "/optionchain", "desc": "Real-time CE/PE strikes, OI, IV, Greeks & quick orders"},
    {"category": "Options Analytics", "name": "GEX Dashboard", "route": "/gex", "desc": "Net Gamma Exposure, Call/Put OI walls & Gamma flip"},
    {"category": "Options Analytics", "name": "Strike Profile (GEX & DEX)", "route": "/strikeprofile", "desc": "Cross-expiry GEX and DEX heatmap across strikes"},
    {"category": "Options Analytics", "name": "Gamma Density & Convexity", "route": "/gammadensity", "desc": "Intraday & expiry Gamma×OI zones with ±1σ/±2σ bands"},
    {"category": "Options Analytics", "name": "3D Vol Surface", "route": "/volsurface", "desc": "3D Implied Volatility surface across strikes and expiries"},
    {"category": "Options Analytics", "name": "IV Smile & Skew", "route": "/ivsmile", "desc": "Call vs Put IV smile and skew diagnostics"},
    {"category": "Options Analytics", "name": "Option Greeks / IV Chart", "route": "/ivchart", "desc": "Historical IV, Delta, Theta, Vega & Gamma plots"},
    {"category": "Options Analytics", "name": "OI Tracker & PCR", "route": "/oitracker", "desc": "CE/PE OI buildup tracker with ATM & PCR overlays"},
    {"category": "Options Analytics", "name": "OI Range Filter", "route": "/oirange", "desc": "Custom strike-range OI filter with auto-refresh"},
    {"category": "Options Analytics", "name": "OI Profile & Butterfly", "route": "/oiprofile", "desc": "Futures candlestick with OI butterfly across strikes"},
    {"category": "Options Analytics", "name": "Max Pain & OI Distribution", "route": "/maxpain", "desc": "Expiry Max Pain strike & loss distribution chart"},
    {"category": "Options Analytics", "name": "Rolling Straddle Chart", "route": "/straddle", "desc": "ATM straddle price + synthetic futures overlay"},
    {"category": "Options Analytics", "name": "Custom Straddle PnL Simulator", "route": "/straddlepnl", "desc": "Simulated intraday ATM straddle P&L with N-pt adjustment"},
    {"category": "Options Analytics", "name": "Futures Arbitrage Scanner", "route": "/arbitrage", "desc": "Real-time NFO/MCX calendar-spread arbitrage + 1-click legs"},
    {"category": "Options Analytics", "name": "Strategy Builder & Payoff", "route": "/strategybuilder", "desc": "Multi-leg options payoff diagram, Greeks & what-if sliders"},
    {"category": "Options Analytics", "name": "Strategy Builder Portfolio", "route": "/strategybuilder/portfolio", "desc": "Saved simulation & paper option strategies"},
    {"category": "Automation & Code", "name": "Flow No-Code Visual Builder", "route": "/flow", "desc": "Drag-and-drop workflow canvas: feed -> condition -> order"},
    {"category": "Automation & Code", "name": "Python Strategy Host", "route": "/python", "desc": "IST-scheduled Python strategies with live editor & logs"},
    {"category": "Automation & Code", "name": "Multi-Leg Strategy RMS", "route": "/strategy", "desc": "Automated multi-leg strategies with risk & target rules"},
    {"category": "Automation & Code", "name": "Chartink Scanner Webhooks", "route": "/chartink", "desc": "Parse Chartink alert webhooks to instant orders"},
    {"category": "Automation & Code", "name": "Platforms & Webhook Builder", "route": "/platforms", "desc": "Amibroker, TradingView, ChartInk & GoCharting setup"},
    {"category": "Automation & Code", "name": "TradingView JSON Generator", "route": "/tradingview", "desc": "Generate exact webhook alerts for TradingView Pine scripts"},
    {"category": "Automation & Code", "name": "GoCharting JSON Generator", "route": "/gocharting", "desc": "Generate webhook JSON templates for GoCharting"},
    {"category": "Automation & Code", "name": "OpenAlgo AI Agent", "route": "/agent", "desc": "OpenAlgo native AI trading assistant & interactive viz"},
    {"category": "Portfolio & Backtest", "name": "Portfolio Backtester", "route": "/portfolio-backtester", "desc": "Weighted equity portfolio tearsheet & crisis tests"},
    {"category": "Portfolio & Backtest", "name": "SIP Backtester", "route": "/sip-backtester", "desc": "Weekly/monthly SIP XIRR vs lumpsum comparison"},
    {"category": "Portfolio & Backtest", "name": "Portfolio Analyzer", "route": "/portfolio-analyzer", "desc": "Holdings concentration, correlation & crisis stress grade"},
    {"category": "Portfolio & Backtest", "name": "Sector Rotation (RRG)", "route": "/sector-rotation", "desc": "Relative Rotation Graph across NSE sectors & indices"},
    {"category": "Portfolio & Backtest", "name": "Historify DuckDB Vault", "route": "/historify", "desc": "Historical symbol scheduler, CSV/DuckDB export & F&O chains"},
    {"category": "Portfolio & Backtest", "name": "Historify Multi-Pane Charts", "route": "/historify/charts", "desc": "Multi-chart candlestick viewer backed by Historify DuckDB"},
    {"category": "Alerts & Monitoring", "name": "Alerts Routing Hub", "route": "/alerts", "desc": "Configure order & system alert notifications across channels"},
    {"category": "Alerts & Monitoring", "name": "Telegram Bot & Broadcast", "route": "/telegram", "desc": "Start/stop Telegram bot & manage authorized chat users"},
    {"category": "Alerts & Monitoring", "name": "WhatsApp Bot & Pairing", "route": "/whatsapp", "desc": "Link WhatsApp alerts & user allowlists"},
    {"category": "Alerts & Monitoring", "name": "Admin & Remote MCP Control", "route": "/admin", "desc": "System settings, FreezeQty, Holidays, Timings & MCP logs"},
    {"category": "Alerts & Monitoring", "name": "Freeze Quantity Editor", "route": "/admin/freeze", "desc": "Customize NSE/BSE/MCX freeze lot limits"},
    {"category": "Alerts & Monitoring", "name": "Market Holidays & Timings", "route": "/admin/holidays", "desc": "Manage exchange holidays and trading windows"},
    {"category": "Alerts & Monitoring", "name": "System Diagnostics", "route": "/admin/diagnostics", "desc": "Run environment, DB, and process health checks"},
    {"category": "Alerts & Monitoring", "name": "Logs & Live Stream", "route": "/logs", "desc": "Order logs, sandbox logs, latency, traffic & IP security"},
    {"category": "Alerts & Monitoring", "name": "Health Monitor Telemetry", "route": "/health", "desc": "Memory, FD, DB, WebSocket & thread metrics"},
    {"category": "Alerts & Monitoring", "name": "API Playground & Rest v1", "route": "/playground", "desc": "Interactive OpenAlgo REST v1 tester & JSON payload runner"},
    {"category": "Alerts & Monitoring", "name": "WebSocket Live Feed Tester", "route": "/websocket/test", "desc": "Test live tick / depth streaming over WS :8765"},
]


@dataclass
class OpenAlgoBridge:
    base_url: str
    ws_url: str
    openalgo_dir: Path
    secrets: SecretVault
    transport: httpx.AsyncBaseTransport | None = None

    def save_api_key(self, api_key: str) -> None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("OpenAlgo API key cannot be empty")
        self.secrets.save_credentials(OPENALGO_SECRET_ID, {"apikey": cleaned})

    def get_api_key(self) -> str | None:
        creds = self.secrets.get_credentials(OPENALGO_SECRET_ID)
        key = creds.get("apikey")
        return key.strip() if isinstance(key, str) and key.strip() else None

    def clear_api_key(self) -> None:
        self.secrets.delete_credentials(OPENALGO_SECRET_ID)

    def _ws_reachable(self) -> bool:
        try:
            parsed = urlparse(self.ws_url)
            host = parsed.hostname or "127.0.0.1"
            port = parsed.port or 8765
            with socket.create_connection((host, port), timeout=0.4):
                return True
        except OSError:
            return False

    def list_broker_plugins(self) -> list[dict[str, Any]]:
        broker_root = self.openalgo_dir / "broker"
        plugins: list[dict[str, Any]] = []
        if broker_root.exists():
            for plugin_file in sorted(broker_root.glob("*/plugin.json")):
                try:
                    raw = json.loads(plugin_file.read_text(encoding="utf-8"))
                    plugins.append(
                        {
                            "id": plugin_file.parent.name,
                            "name": raw.get("broker_name") or raw.get("name") or plugin_file.parent.name,
                            "broker_type": raw.get("broker_type", "IN_stock"),
                            "leverage_config": bool(raw.get("leverage_config", False)),
                            "exchanges": raw.get("supported_exchanges", []),
                        }
                    )
                except Exception:
                    continue
        return plugins

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self.base_url.rstrip("/"),
            timeout=15.0,
            transport=self.transport,
        )

    async def status(self) -> dict[str, Any]:
        api_key = self.get_api_key()
        out: dict[str, Any] = {
            "base_url": self.base_url,
            "ws_url": self.ws_url,
            "server_running": False,
            "ws_running": self._ws_reachable(),
            "apikey_configured": bool(api_key),
            "broker_connected": False,
            "broker_name": None,
            "analyzer_mode": None,
            "funds": None,
            "broker_plugins_count": len(self.list_broker_plugins()),
        }
        async with self._client() as client:
            try:
                host_resp = await client.get("/api/config/host")
                if host_resp.status_code == 200:
                    out["server_running"] = True
            except Exception:
                return out

            if not api_key:
                return out

            try:
                ping_resp = await client.post("/api/v1/ping", json={"apikey": api_key})
                if ping_resp.status_code == 200:
                    pdata = ping_resp.json()
                    if pdata.get("status") == "success":
                        out["broker_connected"] = True
                        out["broker_name"] = pdata.get("data", {}).get("broker") or pdata.get("broker")
            except Exception:
                pass

            try:
                an_resp = await client.post("/api/v1/analyzer", json={"apikey": api_key})
                if an_resp.status_code == 200:
                    out["analyzer_mode"] = an_resp.json().get("data", {}).get("analyze_mode")
            except Exception:
                pass

            try:
                funds_resp = await client.post("/api/v1/funds", json={"apikey": api_key})
                if funds_resp.status_code == 200 and funds_resp.json().get("status") == "success":
                    out["funds"] = funds_resp.json().get("data")
            except Exception:
                pass

        return out

    async def call_v1(self, endpoint: str, payload: dict[str, Any] | None = None) -> tuple[int, dict[str, Any]]:
        clean_ep = endpoint.strip("/")
        if clean_ep not in ALLOWED_READ_ENDPOINTS:
            raise ValueError(f"Unsupported OpenAlgo read endpoint: {clean_ep}")
        api_key = self.get_api_key()
        if not api_key:
            raise PermissionError("OpenAlgo API key not configured. Connect via Broker Hub first.")
        body = {**(payload or {}), "apikey": api_key}
        async with self._client() as client:
            resp = await client.post(f"/api/v1/{clean_ep}", json=body)
            try:
                data = resp.json()
            except Exception:
                data = {"status": "error", "message": resp.text}
            return resp.status_code, data

    @staticmethod
    def _extract_order_quantity(payload: dict[str, Any]) -> int:
        if isinstance(payload.get("orders"), list) and payload["orders"]:
            return sum(max(1, int(item.get("quantity", 1) or 1)) for item in payload["orders"] if isinstance(item, dict))
        if isinstance(payload.get("legs"), list) and payload["legs"]:
            return sum(max(1, int(item.get("quantity", 1) or 1)) for item in payload["legs"] if isinstance(item, dict))
        try:
            return max(1, int(payload.get("quantity", 1) or 1))
        except (TypeError, ValueError):
            return 1

    async def execute_v1(
        self,
        action: str,
        payload: dict[str, Any],
        *,
        state: Any,
        kill_switch_triggered: bool,
        executor: Any | None = None,
    ) -> tuple[int, dict[str, Any]]:
        clean_act = action.strip("/")
        if clean_act not in ALLOWED_EXEC_ENDPOINTS:
            raise ValueError(f"Unsupported OpenAlgo execution action: {clean_act}")
        safe_payload = {**payload}
        safe_payload.pop("apikey", None)
        client_order_id = f"imt_{clean_act}_{uuid4().hex[:10]}"
        exec_mode_label = f"OPENALGO:{executor.config.mode}" if executor is not None else "OPENALGO"

        if clean_act not in DEFENSIVE_EXEC_ENDPOINTS:
            if executor is not None:
                risk_err = executor.check_external_risk(
                    quantity=self._extract_order_quantity(safe_payload),
                    client_order_id=client_order_id,
                    mode_label=exec_mode_label,
                    payload={"action": clean_act, **safe_payload},
                )
                if risk_err:
                    raise PermissionError(f"Risk Firewall blocked {clean_act}: {risk_err}")
            elif kill_switch_triggered:
                raise PermissionError("Kill switch armed: new OpenAlgo orders are blocked until reset.")

        api_key = self.get_api_key()
        if not api_key:
            raise PermissionError("OpenAlgo API key not configured. Connect Upstox/Broker inside Broker Hub first.")

        async with self._client() as client:
            resp = await client.post(f"/api/v1/{clean_act}", json={**safe_payload, "apikey": api_key})
            try:
                data = resp.json()
            except Exception:
                data = {"status": "error", "message": resp.text}

        state.record_order_audit(
            session_id="openalgo_bridge",
            client_order_id=client_order_id,
            mode=exec_mode_label,
            payload={"action": clean_act, **safe_payload},
            response={"http_status": resp.status_code, **data},
        )
        return resp.status_code, data
