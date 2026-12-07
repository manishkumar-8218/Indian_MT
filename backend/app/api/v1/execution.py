from typing import Any, Literal
from uuid import uuid4
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.core.types import to_paise
from app.ports.broker_port import HistoricalDownloadRequest, OrderIntent

router = APIRouter(prefix="/execution", tags=["execution"])


class ExecutionModeBody(BaseModel):
    mode: Literal["PAPER", "SANDBOX_1CR", "OPENALGO_LIVE", "PYTHON_LIVE", "RUST_LIVE"] = "PAPER"
    max_daily_loss_paise: int | None = None
    max_lots_per_order: int | None = None
    lot_size: int | None = None
    max_orders_per_minute: int | None = None
    reset_kill_switch: bool = False


class UnifiedOrderBody(BaseModel):
    action: str = "placeorder"
    symbol: str = "NIFTY"
    exchange: str = "NSE"
    side: Literal["BUY", "SELL"] = "BUY"
    quantity: int = 1
    product: str = "MIS"
    order_type: str = "MARKET"
    price: float = 0.0
    trigger_price: float = 0.0
    strategy: str = "IndianMT_Web"
    instrument_key: str | None = None
    profile_id: str | None = None
    payload: dict[str, Any] = {}


def _status_payload(request: Request) -> dict[str, Any]:
    ex = request.app.state.executor
    return {
        "mode": ex.config.mode,
        "max_daily_loss_paise": ex.config.max_daily_loss_paise,
        "max_lots_per_order": ex.config.max_lots_per_order,
        "lot_size": ex.config.lot_size,
        "max_orders_per_minute": ex.config.max_orders_per_minute,
        "kill_switch_triggered": ex.kill_switch_triggered,
    }


@router.get("/status")
def execution_status(request: Request) -> dict:
    return _status_payload(request)


@router.post("/mode")
async def set_execution_mode(body: ExecutionModeBody, request: Request) -> dict:
    ex = request.app.state.executor
    ex.config.mode = body.mode
    if body.max_daily_loss_paise is not None:
        ex.config.max_daily_loss_paise = body.max_daily_loss_paise
    if body.max_lots_per_order is not None:
        ex.config.max_lots_per_order = body.max_lots_per_order
    if body.lot_size is not None:
        ex.config.lot_size = max(1, body.lot_size)
    if body.max_orders_per_minute is not None:
        ex.config.max_orders_per_minute = max(1, body.max_orders_per_minute)
    if body.reset_kill_switch or body.mode == "PAPER":
        ex.kill_switch_triggered = False

    oa = getattr(request.app.state, "openalgo", None)
    if oa is not None and oa.get_api_key() and body.mode in ("SANDBOX_1CR", "OPENALGO_LIVE"):
        try:
            await oa.call_v1("analyzer/toggle", {"mode": body.mode == "SANDBOX_1CR"})
        except Exception:
            pass

    return {"ok": True, **_status_payload(request)}


@router.post("/order")
async def submit_unified_order(body: UnifiedOrderBody, request: Request) -> JSONResponse:
    """Single Unified Order Entrypoint routing across PAPER, SANDBOX_1CR, OPENALGO_LIVE, PYTHON_LIVE, RUST_LIVE under one Risk Firewall."""
    ex = request.app.state.executor
    state = request.app.state.state
    mode = ex.config.mode

    if mode in ("PAPER", "PYTHON_LIVE", "RUST_LIVE"):
        profiles = {p["id"]: p for p in state.list_broker_profiles()}
        active_exec = next((p for p in profiles.values() if p["is_active_exec"] and p["auth_status"] == "CONNECTED"), None)
        profile_id = body.profile_id or (active_exec["id"] if active_exec else None)
        if mode == "PYTHON_LIVE":
            if not profile_id:
                raise HTTPException(status_code=400, detail="Select a connected broker account in the order ticket first.")
            selected_profile = profiles.get(profile_id)
            if not selected_profile or selected_profile["auth_status"] != "CONNECTED":
                raise HTTPException(status_code=400, detail="That broker account is not connected. Reconnect it in Broker Connections.")
        inst_key = body.instrument_key
        selected_profile = profiles.get(profile_id) if profile_id else None
        if mode == "PYTHON_LIVE" and not inst_key and selected_profile:
            adapter = request.app.state.registry.get(selected_profile["provider"])
            if selected_profile["provider"] == "upstox_v3" and hasattr(adapter, "_resolve_instrument_key"):
                from datetime import date

                is_idx = body.exchange.endswith("_INDEX")
                req_exch = body.exchange.replace("_INDEX", "")
                inst_key = await adapter._resolve_instrument_key(
                    HistoricalDownloadRequest(
                        asset_class="INDEX" if is_idx else "EQ",
                        symbol=body.symbol,
                        exchange=req_exch,
                        interval="1d",
                        from_date=date.today(),
                        to_date=date.today(),
                    )
                )
            elif hasattr(adapter, "resolve_order_instrument_key"):
                try:
                    inst_key = await adapter.resolve_order_instrument_key(body.symbol, body.exchange)
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc))

        intent = OrderIntent(
            client_order_id=f"imt_{uuid4().hex[:10]}",
            symbol=body.symbol.upper(),
            instrument_key=inst_key or f"{body.exchange}|{body.symbol.upper()}",
            exchange=body.exchange,
            side=body.side,
            quantity=max(1, body.quantity),
            order_type=body.order_type,  # type: ignore[arg-type]
            product="INTRADAY" if body.product == "MIS" else "DELIVERY",  # type: ignore[arg-type]
            price_paise=to_paise(body.price),
            trigger_price_paise=to_paise(body.trigger_price),
            tag=body.strategy,
        )
        res = await ex.submit_order(intent, profile_id=profile_id)
        if res.get("status") == "REJECTED_RISK":
            raise HTTPException(status_code=403, detail=str(res.get("reason", "Risk Firewall rejected order")))
        return JSONResponse(status_code=200, content={"mode": mode, **res})

    # SANDBOX_1CR or OPENALGO_LIVE -> single unified firewall + OpenAlgo bridge
    oa = request.app.state.openalgo
    oa_body = (
        dict(body.payload)
        if body.payload
        else {
            "strategy": body.strategy,
            "symbol": body.symbol.upper(),
            "exchange": body.exchange,
            "action": body.side,
            "quantity": body.quantity,
            "pricetype": body.order_type,
            "product": body.product,
            "price": 0 if body.order_type == "MARKET" else body.price,
            "trigger_price": body.trigger_price,
        }
    )
    try:
        if oa.get_api_key():
            await oa.call_v1("analyzer/toggle", {"mode": mode == "SANDBOX_1CR"})
        code, data = await oa.execute_v1(
            body.action,
            oa_body,
            state=state,
            kill_switch_triggered=ex.kill_switch_triggered,
            executor=ex,
        )
        return JSONResponse(status_code=code, content={"unified_mode": mode, **data})
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/kill-switch")
async def panic_kill_switch(request: Request) -> dict:
    res = await request.app.state.executor.trigger_kill_switch()
    oa = getattr(request.app.state, "openalgo", None)
    oa_cancel = None
    if oa is not None and oa.get_api_key():
        try:
            _, oa_cancel = await oa.execute_v1(
                "cancelallorder",
                {"strategy": "IndianMT_Web"},
                state=request.app.state.state,
                kill_switch_triggered=True,
                executor=request.app.state.executor,
            )
        except Exception:
            pass
    await request.app.state.ws_hub.broadcast("kill_switch_triggered", res)
    return {"ok": True, **res, "openalgo_cancel": oa_cancel}


@router.get("/audit")
def execution_audit(request: Request) -> dict:
    return {"audit": request.app.state.state.list_order_audit()}
