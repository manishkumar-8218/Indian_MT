from datetime import date
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.ports.broker_port import HistoricalDownloadRequest

router = APIRouter(prefix="/downloads", tags=["downloads"])


class BrokerDownloadBody(BaseModel):
    profile_id: str | None = None
    asset_class: str = "EQ"
    symbol: str
    exchange: str = "NSE"
    interval: str = "1m"
    from_date: date
    to_date: date
    instrument_key: str | None = None
    expiry: date | None = None
    strike_paise: int | None = None
    option_type: str | None = None
    rolling_strike: str | None = None


class SyncItem(BaseModel):
    symbol: str
    asset_class: str = "EQ"
    exchange: str = "NSE"


class IncrementalSyncBody(BaseModel):
    profile_id: str | None = None
    items: list[SyncItem] | None = None
    symbol: str | None = None
    asset_class: str = "EQ"
    exchange: str = "NSE"
    include_daily: bool = True
    include_intraday_1m: bool = True
    include_live_today: bool = True
    lookback_days_new: int = 120


class LiveSyncToggleBody(BaseModel):
    enabled: bool = True
    profile_id: str | None = None
    interval_sec: int = 60
    items: list[SyncItem] = []


class UpstoxOptionHistoryBody(BaseModel):
    profile_id: str = "upstox_v3"
    underlyings: list[str] = Field(default_factory=lambda: ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"])
    from_date: date = date(2020, 1, 1)
    to_date: date = Field(default_factory=date.today)
    expiry_type: str = "ALL"
    daily_update: bool = False
    roots: dict[str, dict[str, str]] | None = None
    all_listed: bool = False
    exchange: str = "ALL"
    search: str = ""


class UpstoxBulkSpotBody(BaseModel):
    profile_id: str = "upstox_v3"
    symbols: list[str] = []
    instrument_keys: list[str] = []
    exchange: str = "ALL"
    search: str = ""
    from_date: date = date(2000, 1, 1)
    to_date: date = Field(default_factory=date.today)
    daily_update: bool = False


class UpstoxBulkFuturesBody(BaseModel):
    profile_id: str = "upstox_v3"
    roots: dict[str, dict[str, str]] = {}
    all_listed: bool = False
    exchange: str = "ALL"
    search: str = ""
    from_date: date = date(2000, 1, 1)
    to_date: date = Field(default_factory=date.today)
    daily_update: bool = False


def _resolve_active_data_profile(state, explicit_id: str | None) -> str:
    if explicit_id:
        return explicit_id
    active = next((p for p in state.list_broker_profiles() if p["is_active_data"]), None)
    if not active:
        raise HTTPException(status_code=400, detail="No active data broker toggled ON")
    return active["id"]


@router.get("")
def list_downloads(request: Request) -> dict:
    return {"jobs": request.app.state.state.list_download_jobs()}


@router.get("/vault/coverage")
def vault_coverage(request: Request) -> dict:
    return request.app.state.query.get_coverage_summary()


@router.get("/vault/inventory")
def vault_inventory(
    request: Request,
    dataset: str = "ALL",
    asset_class: str = "ALL",
    exchange: str = "ALL",
    search: str = "",
    limit: int = 250,
    offset: int = 0,
    refresh: bool = False,
) -> dict:
    return request.app.state.query.get_vault_inventory(
        dataset=dataset,
        asset_class=asset_class,
        exchange=exchange,
        search=search,
        limit=limit,
        offset=offset,
        refresh=refresh,
    )


@router.post("/vault/reset")
async def reset_historical_vault(request: Request) -> dict:
    """Delete only market candle partitions and their download markers."""
    result = await request.app.state.ingestion.reset_historical_vault()
    request.app.state.query._coverage_cache = None
    return result


@router.post("/options/upstox")
async def sync_upstox_options(body: UpstoxOptionHistoryBody, request: Request) -> dict:
    try:
        roots = body.roots or {}
        if body.all_listed and not roots:
            catalog = await request.app.state.ingestion.get_upstox_catalog(dataset="options", exchange=body.exchange, search=body.search, limit=100000)
            roots = {}
            for item in catalog["items"]:
                key = item["underlying_key"]
                symbol = item["underlying_symbol"].upper()
                alias = symbol if item["exchange"] == "NSE" else f"{symbol}.BSE"
                roots[alias] = {"instrument_key": key, "exchange": item["exchange"], "asset_class": "INDEX" if "_INDEX|" in key else "EQ"}
        job_id = await request.app.state.ingestion.start_upstox_option_history(
            profile_id=body.profile_id,
            underlyings=list(roots) if roots else body.underlyings,
            from_date=body.from_date,
            to_date=body.to_date,
            expiry_type=body.expiry_type,
            daily_update=body.daily_update,
            roots=roots or None,
        )
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"job_id": job_id, "profile_id": body.profile_id, "daily_update": body.daily_update}


@router.get("/catalog/upstox")
async def upstox_catalog(request: Request, dataset: str = "spot", exchange: str = "ALL", search: str = "", offset: int = 0, limit: int = 50) -> dict:
    if dataset not in {"spot", "futures", "options"}:
        raise HTTPException(status_code=400, detail="dataset must be spot, futures, or options")
    return await request.app.state.ingestion.get_upstox_catalog(dataset=dataset, exchange=exchange, search=search, offset=max(0, offset), limit=min(100, max(1, limit)))


@router.post("/spot/upstox")
async def start_upstox_spot(body: UpstoxBulkSpotBody, request: Request) -> dict:
    try:
        job_id = await request.app.state.ingestion.start_upstox_spot_bulk(profile_id=body.profile_id, symbols=body.symbols, instrument_keys=body.instrument_keys,
            exchange=body.exchange, search=body.search, from_date=body.from_date, to_date=body.to_date, daily_update=body.daily_update)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"job_id": job_id, "daily_update": body.daily_update}


@router.post("/futures/upstox")
async def start_upstox_futures(body: UpstoxBulkFuturesBody, request: Request) -> dict:
    try:
        roots = body.roots
        if body.all_listed and not roots:
            catalog = await request.app.state.ingestion.get_upstox_catalog(dataset="futures", exchange=body.exchange, search=body.search, limit=100000)
            roots = {}
            for item in catalog["items"]:
                symbol = item["underlying_symbol"].upper()
                alias = symbol if item["exchange"] == "NSE" else f"{symbol}.BSE"
                roots[alias] = {"instrument_key": item["underlying_key"], "exchange": item["exchange"], "asset_class": "INDEX" if "_INDEX|" in item["underlying_key"] else "EQ"}
        job_id = await request.app.state.ingestion.start_upstox_futures(profile_id=body.profile_id, roots=roots,
            from_date=body.from_date, to_date=body.to_date, daily_update=body.daily_update, exchange=body.exchange, search=body.search)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"job_id": job_id, "daily_update": body.daily_update}


@router.get("/vault/symbol")
def vault_symbol_coverage(symbol: str, request: Request) -> dict:
    return request.app.state.query.get_symbol_coverage(symbol)


@router.post("/sync")
async def sync_vault_incremental(body: IncrementalSyncBody, request: Request) -> dict:
    """Update Parquet Vault incrementally from last stored bar up to today's live intraday candles."""
    pid = _resolve_active_data_profile(request.app.state.state, body.profile_id)
    ingestion = request.app.state.ingestion
    targets = body.items or (
        [SyncItem(symbol=body.symbol, asset_class=body.asset_class, exchange=body.exchange)]
        if body.symbol
        else []
    )
    if not targets:
        raise HTTPException(status_code=400, detail="Provide 'symbol' or 'items' to sync")

    results = []
    for it in targets:
        res = await ingestion.sync_symbol_incremental(
            profile_id=pid,
            symbol=it.symbol,
            asset_class=it.asset_class,
            exchange=it.exchange,
            include_daily=body.include_daily,
            include_intraday_1m=body.include_intraday_1m,
            include_live_today=body.include_live_today,
            lookback_days_new=body.lookback_days_new,
        )
        results.append(res)
    return {"ok": True, "profile_id": pid, "synced": results}


@router.get("/live-sync/status")
def get_live_sync_status(request: Request) -> dict:
    return request.app.state.ingestion.live_sync_status()


@router.post("/live-sync")
async def toggle_live_sync(body: LiveSyncToggleBody, request: Request) -> dict:
    ingestion = request.app.state.ingestion
    if not body.enabled:
        return await ingestion.stop_live_sync()
    pid = _resolve_active_data_profile(request.app.state.state, body.profile_id)
    items = [it.model_dump() for it in body.items]
    if not items:
        watchlists = request.app.state.state.list_watchlists()
        items = watchlists[0]["items"] if watchlists else [{"symbol": "NIFTY", "exchange": "NSE", "asset_class": "INDEX"}]
    return await ingestion.start_live_sync(profile_id=pid, items=items, interval_sec=body.interval_sec)


@router.post("/broker")
async def start_broker_download(body: BrokerDownloadBody, request: Request) -> dict:
    state = request.app.state.state
    ingestion = request.app.state.ingestion
    pid = body.profile_id
    if not pid:
        active = next((p for p in state.list_broker_profiles() if p["is_active_data"]), None)
        if not active:
            raise HTTPException(status_code=400, detail="No active data broker toggled ON")
        pid = active["id"]

    req = HistoricalDownloadRequest(
        asset_class=body.asset_class,
        symbol=body.symbol,
        exchange=body.exchange,
        interval=body.interval,
        from_date=body.from_date,
        to_date=body.to_date,
        instrument_key=body.instrument_key,
        expiry=body.expiry,
        strike_paise=body.strike_paise,
        option_type=body.option_type,
        rolling_strike=body.rolling_strike,
    )
    job_id = await ingestion.start_broker_download(pid, req)
    return {"job_id": job_id, "profile_id": pid}


@router.post("/{job_id}/pause")
def pause_download(job_id: str, request: Request) -> dict:
    request.app.state.ingestion.request_pause(job_id)
    return {"ok": True, "job_id": job_id, "status": "PAUSED"}


@router.post("/{job_id}/resume")
async def resume_download(job_id: str, request: Request) -> dict:
    try:
        await request.app.state.ingestion.resume_job(job_id)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=409 if isinstance(exc, ValueError) else 404, detail=str(exc)) from exc
    return {"ok": True, "job_id": job_id, "status": "RUNNING"}
