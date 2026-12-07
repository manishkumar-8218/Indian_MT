import math
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Query, Request
import numpy as np

from app.engine.indicators import ema, rsi, sma, vwap_intraday

router = APIRouter(prefix="/market", tags=["market"])


def _clean_float_list(arr: np.ndarray) -> list[float | None]:
    return [None if (math.isnan(float(x)) or math.isinf(float(x))) else round(float(x), 2) for x in arr]


@router.get("/search")
def search_symbols(request: Request, q: str = Query(..., min_length=1)) -> dict:
    vault_dir = request.app.state.query.vault_dir
    import duckdb
    glob = (vault_dir / "bars_underlying" / "**" / "*.parquet").as_posix()
    if not any((vault_dir / "bars_underlying").rglob("*.parquet")):
        return {"symbols": []}
    con = duckdb.connect(":memory:")
    try:
        rows = con.sql(
            f"""
            SELECT DISTINCT symbol, segment, exchange
            FROM read_parquet('{glob}', hive_partitioning=true)
            WHERE UPPER(symbol) LIKE ?
            ORDER BY symbol
            LIMIT 25
            """,
            params=[f"%{q.upper()}%"],
        ).fetchall()
        return {"symbols": [{"symbol": r[0], "segment": r[1], "exchange": r[2]} for r in rows]}
    finally:
        con.close()


def _compute_indicators(df, indicators: str) -> dict[str, list[float | None]]:
    ind_out: dict[str, list[float | None]] = {}
    if indicators.strip() and indicators.strip().lower() != "none":
        ts = df["ts_utc_us"].to_numpy()
        hi = df["high_paise"].to_numpy() / 100.0
        lo = df["low_paise"].to_numpy() / 100.0
        cl = df["close_paise"].to_numpy() / 100.0
        vol = df["volume"].to_numpy()
        for token in [t.strip() for t in indicators.split(",") if t.strip()]:
            if token.startswith("sma:"):
                p = int(token.split(":")[1])
                ind_out[token] = _clean_float_list(sma(cl, p))
            elif token.startswith("ema:"):
                p = int(token.split(":")[1])
                ind_out[token] = _clean_float_list(ema(cl, p))
            elif token == "vwap":
                ind_out["vwap"] = _clean_float_list(vwap_intraday(ts, hi, lo, cl, vol))
            elif token.startswith("rsi:"):
                p = int(token.split(":")[1])
                ind_out[token] = _clean_float_list(rsi(cl, p))
    return ind_out


@router.get("/candles")
def get_candles(
    request: Request,
    symbol: str,
    timeframe: str = "5m",
    start_utc_us: int | None = None,
    end_utc_us: int | None = None,
    indicators: str = "",
    limit: int | None = None,
) -> dict:
    df = request.app.state.query.get_underlying_candles(
        symbol=symbol,
        timeframe=timeframe,
        start_utc_us=start_utc_us,
        end_utc_us=end_utc_us,
        limit_bars=limit,
    )
    if df.is_empty():
        return {"symbol": symbol, "timeframe": timeframe, "candles": [], "indicators": {}, "coverage": request.app.state.query.get_symbol_coverage(symbol)}

    candles = [
        {
            "time": int(r["ts_utc_us"] // 1_000_000),  # epoch seconds for Lightweight Charts
            "open": r["open_paise"] / 100.0,
            "high": r["high_paise"] / 100.0,
            "low": r["low_paise"] / 100.0,
            "close": r["close_paise"] / 100.0,
            "volume": int(r["volume"]),
            "oi": int(r["oi"]),
        }
        for r in df.iter_rows(named=True)
    ]

    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "candles": candles,
        "indicators": _compute_indicators(df, indicators),
        "coverage": request.app.state.query.get_symbol_coverage(symbol),
    }


@router.get("/option-chain")
def get_option_chain(
    request: Request,
    underlying: str,
    ts_utc_us: int,
    expiry: str | None = None,
) -> dict:
    df = request.app.state.query.get_option_chain_slice(
        underlying=underlying, ts_utc_us=ts_utc_us, expiry=expiry
    )
    return {"underlying": underlying, "rows": df.to_dicts() if not df.is_empty() else []}


@router.get("/option-underlyings")
def list_option_underlyings(request: Request) -> dict:
    return {"underlyings": request.app.state.query.list_option_underlyings()}


@router.get("/option-expiries")
def list_option_expiries(
    request: Request,
    underlying: str = "NIFTY",
    timeframe: str = "1m",
) -> dict:
    expiries = request.app.state.query.list_option_expiries(underlying, timeframe=timeframe)
    return {"underlying": underlying.upper(), "timeframe": timeframe, "expiries": expiries}


@router.get("/historical-option-chain")
def get_historical_option_chain(
    request: Request,
    underlying: str = "NIFTY",
    expiry: str | None = None,
    at_ist: str | None = None,
    strike_count: int = 0,
    timeframe: str = "1m",
) -> dict:
    return request.app.state.query.get_historical_option_chain_view(
        underlying=underlying,
        expiry=expiry,
        at_ist=at_ist,
        strike_count=strike_count,
        timeframe=timeframe,
    )


@router.get("/option-candles")
def get_option_contract_candles(
    request: Request,
    underlying: str,
    expiry: str,
    strike: float,
    option_type: str = "CE",
    timeframe: str = "5m",
    indicators: str = "",
    limit: int | None = None,
    start_ist: str | None = None,
    end_ist: str | None = None,
) -> dict:
    ist = timezone(timedelta(hours=5, minutes=30))

    def to_utc_us(value: str | None) -> int | None:
        if not value:
            return None
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ist)
        return int(dt.astimezone(timezone.utc).timestamp() * 1_000_000)

    opt_i8 = 1 if option_type.strip().upper() == "CE" else -1
    strike_paise = int(round(strike * 100.0))
    df = request.app.state.query.get_option_contract_candles(
        underlying=underlying,
        expiry=expiry,
        strike_paise=strike_paise,
        option_type=opt_i8,
        timeframe=timeframe,
        limit_bars=limit,
        start_utc_us=to_utc_us(start_ist),
        end_utc_us=to_utc_us(end_ist),
    )
    if df.is_empty():
        return {"symbol": f"{underlying.upper()} {expiry} {int(round(strike))} {option_type.upper()}", "timeframe": timeframe, "candles": [], "indicators": {}}

    candles = [
        {
            "time": int(r["ts_utc_us"] // 1_000_000),
            "open": r["open_paise"] / 100.0,
            "high": r["high_paise"] / 100.0,
            "low": r["low_paise"] / 100.0,
            "close": r["close_paise"] / 100.0,
            "volume": int(r["volume"]),
            "oi": int(r["oi"]),
        }
        for r in df.iter_rows(named=True)
    ]
    return {
        "symbol": f"{underlying.upper()} {expiry} {int(round(strike))} {option_type.upper()}",
        "underlying": underlying.upper(),
        "expiry": expiry,
        "strike": strike,
        "option_type": option_type.upper(),
        "timeframe": timeframe,
        "candles": candles,
        "indicators": _compute_indicators(df, indicators),
    }
