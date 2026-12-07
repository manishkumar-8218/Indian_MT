from datetime import date, datetime, timezone, timedelta
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.engine.friction import FrictionConfig
from app.engine.strategy_spec import StrategyDagSpec, StrategySpec

router = APIRouter(prefix="/backtests", tags=["backtests"])
IST = timezone(timedelta(hours=5, minutes=30))


class BacktestRunRequest(BaseModel):
    start_date: date
    end_date: date
    strategy: StrategySpec | None = None
    dag: StrategyDagSpec | None = None
    include_friction: bool = True
    slippage_points: float = 0.35


@router.get("/options-coverage")
def options_vault_coverage(request: Request) -> dict:
    cov = request.app.state.query.get_coverage_summary()
    out: dict[str, dict] = {}
    for row in cov.get("options", []):
        if row.get("timeframe") == "1m":
            out[row["underlying"]] = {
                "expiries": row["expiries"],
                "rows": row["rows"],
                "min_date": datetime.fromtimestamp(row["min_ts"] / 1e6, IST).strftime("%Y-%m-%d"),
                "max_date": datetime.fromtimestamp(row["max_ts"] / 1e6, IST).strftime("%Y-%m-%d"),
            }
    return {"underlyings": out}


@router.post("/run")
def run_backtest(body: BacktestRunRequest, request: Request) -> dict:
    friction = FrictionConfig(enabled=body.include_friction, slippage_points=body.slippage_points)
    try:
        return request.app.state.backtester.run(
            start_date=body.start_date,
            end_date=body.end_date,
            strategy=body.strategy,
            dag=body.dag,
            friction=friction,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("")
def list_backtests(request: Request) -> dict:
    return {"runs": request.app.state.state.list_backtest_runs()}


@router.get("/{run_id}")
def get_backtest(run_id: str, request: Request) -> dict:
    run = request.app.state.state.get_backtest_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Backtest run not found")
    return run
