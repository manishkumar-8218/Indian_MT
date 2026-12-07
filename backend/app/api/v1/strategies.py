from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.engine.strategy_spec import StrategySpec

router = APIRouter(prefix="/strategies", tags=["strategies"])


class SaveStrategyBody(BaseModel):
    strategy: StrategySpec


class RenameStrategyBody(BaseModel):
    name: str


@router.get("")
def list_strategies(request: Request) -> dict:
    return {"strategies": request.app.state.state.list_strategies()}


@router.post("")
def save_strategy(body: SaveStrategyBody, request: Request) -> dict:
    try:
        sid = request.app.state.state.create_strategy(
            body.strategy.name, body.strategy.model_dump(mode="json")
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "id": sid}


@router.patch("/{strategy_id}")
def rename_strategy(strategy_id: str, body: RenameStrategyBody, request: Request) -> dict:
    try:
        request.app.state.state.rename_strategy(strategy_id, body.name)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "id": strategy_id}


@router.put("/{strategy_id}")
def update_strategy(strategy_id: str, body: SaveStrategyBody, request: Request) -> dict:
    try:
        request.app.state.state.update_strategy(
            strategy_id, body.strategy.name, body.strategy.model_dump(mode="json")
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"ok": True, "id": strategy_id}


@router.delete("/{strategy_id}")
def delete_strategy(strategy_id: str, request: Request) -> dict:
    if not request.app.state.state.delete_strategy(strategy_id):
        raise HTTPException(status_code=404, detail="Strategy not found.")
    return {"ok": True, "id": strategy_id}
