from datetime import datetime
from zoneinfo import ZoneInfo
import numpy as np

IST = ZoneInfo("Asia/Kolkata")


def sma(values: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(values), np.nan, dtype=np.float64)
    if period <= 0 or len(values) < period:
        return out
    csum = np.cumsum(values, dtype=np.float64)
    out[period - 1 :] = (csum[period - 1 :] - np.concatenate(([0.0], csum[:-period]))) / period
    return out


def ema(values: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(values), np.nan, dtype=np.float64)
    if period <= 0 or len(values) < period:
        return out
    alpha = 2.0 / (period + 1.0)
    out[period - 1] = float(np.mean(values[:period]))
    for i in range(period, len(values)):
        out[i] = alpha * values[i] + (1.0 - alpha) * out[i - 1]
    return out


def vwap_intraday(
    ts_utc_us: np.ndarray,
    high: np.ndarray,
    low: np.ndarray,
    close: np.ndarray,
    volume: np.ndarray,
) -> np.ndarray:
    """Session-reset VWAP (resets cleanly on every IST calendar day)."""
    out = np.full(len(close), np.nan, dtype=np.float64)
    typical = (high + low + close) / 3.0
    cum_pv = 0.0
    cum_vol = 0.0
    prev_day = None
    for i in range(len(close)):
        day = datetime.fromtimestamp(ts_utc_us[i] / 1_000_000.0, tz=IST).date()
        if day != prev_day:
            cum_pv = 0.0
            cum_vol = 0.0
            prev_day = day
        v = float(max(volume[i], 0))
        if v > 0:
            cum_pv += typical[i] * v
            cum_vol += v
        out[i] = (cum_pv / cum_vol) if cum_vol > 0 else typical[i]
    return out


def rsi(values: np.ndarray, period: int = 14) -> np.ndarray:
    out = np.full(len(values), np.nan, dtype=np.float64)
    if len(values) <= period:
        return out
    deltas = np.diff(values)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    avg_g = float(np.mean(gains[:period]))
    avg_l = float(np.mean(losses[:period]))
    out[period] = 100.0 if avg_l == 0 else 100.0 - (100.0 / (1.0 + avg_g / avg_l))
    for i in range(period + 1, len(values)):
        avg_g = (avg_g * (period - 1) + gains[i - 1]) / period
        avg_l = (avg_l * (period - 1) + losses[i - 1]) / period
        out[i] = 100.0 if avg_l == 0 else 100.0 - (100.0 / (1.0 + avg_g / avg_l))
    return out
