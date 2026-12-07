from typing import Any
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/watchlists", tags=["watchlists"])


class WatchlistItemBody(BaseModel):
    symbol: str
    exchange: str = "NSE"
    asset_class: str = "EQ"


class SaveWatchlistBody(BaseModel):
    id: str | None = None
    name: str
    items: list[WatchlistItemBody] = []
    auto_sync: bool = False


@router.get("")
def list_watchlists(request: Request) -> dict:
    return {"watchlists": request.app.state.state.list_watchlists()}


@router.post("")
def save_watchlist(body: SaveWatchlistBody, request: Request) -> dict:
    wl = request.app.state.state.save_watchlist(
        name=body.name,
        items=[it.model_dump() for it in body.items],
        watchlist_id=body.id,
        auto_sync=body.auto_sync,
    )
    return {"ok": True, "watchlist": wl}


@router.delete("/{watchlist_id}")
def delete_watchlist(watchlist_id: str, request: Request) -> dict:
    request.app.state.state.delete_watchlist(watchlist_id)
    return {"ok": True, "watchlist_id": watchlist_id}


@router.post("/{watchlist_id}/sync")
async def sync_watchlist(watchlist_id: str, request: Request) -> dict:
    state = request.app.state.state
    ingestion = request.app.state.ingestion
    wls = {w["id"]: w for w in state.list_watchlists()}
    wl = wls.get(watchlist_id)
    if not wl:
        raise HTTPException(status_code=404, detail="Watchlist not found")
    active = next((p for p in state.list_broker_profiles() if p["is_active_data"]), None)
    if not active:
        raise HTTPException(status_code=400, detail="No active data broker toggled ON")
    results: list[dict[str, Any]] = []
    for it in wl["items"]:
        try:
            res = await ingestion.sync_symbol_incremental(
                profile_id=active["id"],
                symbol=it["symbol"],
                asset_class=it.get("asset_class", "EQ"),
                exchange=it.get("exchange", "NSE"),
                include_daily=True,
                include_intraday_1m=True,
                include_live_today=True,
            )
            results.append(res)
        except Exception as exc:
            results.append({"symbol": it.get("symbol"), "error": str(exc)})
    return {"ok": True, "watchlist_id": watchlist_id, "results": results}
