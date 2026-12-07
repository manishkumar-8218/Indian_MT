from typing import Any
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.adapters.openalgo_bridge import OPENALGO_FEATURE_CATALOG

router = APIRouter(prefix="/oa", tags=["openalgo"])


class ApiKeyRequest(BaseModel):
    apikey: str


class ForwardBody(BaseModel):
    payload: dict[str, Any] = {}


@router.get("/status")
async def oa_status(request: Request) -> dict:
    return await request.app.state.openalgo.status()


@router.post("/connect")
async def oa_connect(body: ApiKeyRequest, request: Request) -> dict:
    try:
        request.app.state.openalgo.save_api_key(body.apikey)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return await request.app.state.openalgo.status()


@router.delete("/connect")
async def oa_disconnect(request: Request) -> dict:
    request.app.state.openalgo.clear_api_key()
    return {"ok": True}


@router.get("/brokers")
def oa_list_brokers(request: Request) -> dict:
    plugins = request.app.state.openalgo.list_broker_plugins()
    return {"count": len(plugins), "brokers": plugins}


@router.get("/features")
def oa_features_catalog(request: Request) -> dict:
    base = request.app.state.openalgo.base_url.rstrip("/")
    items = [{**item, "url": f"{base}{item['route']}"} for item in OPENALGO_FEATURE_CATALOG]
    return {"count": len(items), "features": items}


@router.post("/v1/{endpoint:path}")
async def oa_call_v1(endpoint: str, body: dict[str, Any], request: Request) -> JSONResponse:
    try:
        code, data = await request.app.state.openalgo.call_v1(endpoint, body)
        return JSONResponse(status_code=code, content=data)
    except PermissionError as e:
        raise HTTPException(status_code=401, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/execute/{action}")
async def oa_execute_v1(action: str, body: dict[str, Any], request: Request) -> JSONResponse:
    try:
        code, data = await request.app.state.openalgo.execute_v1(
            action,
            body,
            state=request.app.state.state,
            kill_switch_triggered=request.app.state.executor.kill_switch_triggered,
            executor=request.app.state.executor,
        )
        return JSONResponse(status_code=code, content=data)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
