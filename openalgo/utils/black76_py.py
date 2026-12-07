"""Pure-Python NumPy Black-76 fallback when opengreeks native extension is blocked by Windows App Control."""

import math
import numpy as np


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def _norm_pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def _price_b76(F: float, K: float, r: float, t: float, sigma: float, flag: str) -> float:
    if t <= 0 or sigma <= 0:
        disc = math.exp(-r * max(t, 0.0))
        return disc * (max(F - K, 0.0) if flag == "c" else max(K - F, 0.0))
    sqrt_t = math.sqrt(t)
    d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    disc = math.exp(-r * t)
    if flag == "c":
        return disc * (F * _norm_cdf(d1) - K * _norm_cdf(d2))
    return disc * (K * _norm_cdf(-d2) - F * _norm_cdf(-d1))


def implied_volatility(price: float, F: float, K: float, r: float, t: float, flag: str) -> float:
    if price <= 0 or F <= 0 or K <= 0 or t <= 0:
        return float("nan")
    disc = math.exp(-r * t)
    intrinsic = disc * (max(F - K, 0.0) if flag == "c" else max(K - F, 0.0))
    if price <= intrinsic:
        return float("nan")
    lo, hi = 1e-4, 5.0
    sigma = 0.20
    for _ in range(40):
        p = _price_b76(F, K, r, t, sigma, flag)
        diff = p - price
        if abs(diff) < 1e-5:
            return sigma
        if diff > 0:
            hi = sigma
        else:
            lo = sigma
        sqrt_t = math.sqrt(t)
        d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
        v_raw = disc * F * _norm_pdf(d1) * sqrt_t
        if v_raw > 1e-8:
            cand = sigma - diff / v_raw
            sigma = cand if lo < cand < hi else 0.5 * (lo + hi)
        else:
            sigma = 0.5 * (lo + hi)
    return sigma


def black(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    return _price_b76(F, K, r, t, sigma, flag)


def black_array(flag: str, Fs, Ks, ts, r: float, sigmas) -> np.ndarray:
    return np.array([black(flag, float(f), float(k), float(t), float(r), float(s)) for f, k, t, s in zip(Fs, Ks, ts, sigmas)], dtype=float)


def delta(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    sqrt_t = math.sqrt(max(t, 1e-9))
    d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
    disc = math.exp(-r * t)
    return disc * _norm_cdf(d1) if flag == "c" else -disc * _norm_cdf(-d1)


def gamma(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    sqrt_t = math.sqrt(max(t, 1e-9))
    d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
    return math.exp(-r * t) * _norm_pdf(d1) / (F * sigma * sqrt_t)


def theta(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    sqrt_t = math.sqrt(max(t, 1e-9))
    d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    disc = math.exp(-r * t)
    term1 = -disc * F * _norm_pdf(d1) * sigma / (2.0 * sqrt_t)
    if flag == "c":
        annual = term1 + r * disc * (F * _norm_cdf(d1) - K * _norm_cdf(d2))
    else:
        annual = term1 + r * disc * (K * _norm_cdf(-d2) - F * _norm_cdf(-d1))
    return annual / 365.0


def vega(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    sqrt_t = math.sqrt(max(t, 1e-9))
    d1 = (math.log(F / K) + 0.5 * sigma * sigma * t) / (sigma * sqrt_t)
    return math.exp(-r * t) * F * _norm_pdf(d1) * sqrt_t / 100.0


def rho(flag: str, F: float, K: float, t: float, r: float, sigma: float) -> float:
    return -t * _price_b76(F, K, r, t, sigma, flag) / 100.0


def implied_volatility_array(prices, Fs, Ks, r: float, ts, flag: str) -> np.ndarray:
    return np.array([implied_volatility(float(p), float(f), float(k), float(r), float(t), flag) for p, f, k, t in zip(prices, Fs, Ks, ts)], dtype=float)


def delta_array(flag: str, Fs, Ks, ts, r: float, sigmas) -> np.ndarray:
    return np.array([delta(flag, float(f), float(k), float(t), float(r), float(s)) for f, k, t, s in zip(Fs, Ks, ts, sigmas)], dtype=float)


def gamma_array(flag: str, Fs, Ks, ts, r: float, sigmas) -> np.ndarray:
    return np.array([gamma(flag, float(f), float(k), float(t), float(r), float(s)) for f, k, t, s in zip(Fs, Ks, ts, sigmas)], dtype=float)


def theta_array(flag: str, Fs, Ks, ts, r: float, sigmas) -> np.ndarray:
    return np.array([theta(flag, float(f), float(k), float(t), float(r), float(s)) for f, k, t, s in zip(Fs, Ks, ts, sigmas)], dtype=float)


def vega_array(flag: str, Fs, Ks, ts, r: float, sigmas) -> np.ndarray:
    return np.array([vega(flag, float(f), float(k), float(t), float(r), float(s)) for f, k, t, s in zip(Fs, Ks, ts, sigmas)], dtype=float)
