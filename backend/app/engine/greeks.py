import math

DEFAULT_R = 0.065
_INV_SQRT_2 = 1.0 / math.sqrt(2.0)
_INV_SQRT_2PI = 1.0 / math.sqrt(2.0 * math.pi)


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x * _INV_SQRT_2))


def _norm_pdf(x: float) -> float:
    return _INV_SQRT_2PI * math.exp(-0.5 * x * x)


def bs_price(
    spot: float,
    strike: float,
    tte_years: float,
    sigma: float,
    is_call: bool,
    r: float = DEFAULT_R,
) -> float:
    """Black-Scholes-Merton European option price (pure stdlib math, zero DLL deps)."""
    if tte_years <= 1e-8 or sigma <= 1e-8:
        intrinsic = (spot - strike) if is_call else (strike - spot)
        return max(0.0, intrinsic)
    sqrt_t = math.sqrt(tte_years)
    d1 = (math.log(spot / strike) + (r + 0.5 * sigma * sigma) * tte_years) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    df = math.exp(-r * tte_years)
    if is_call:
        return spot * _norm_cdf(d1) - strike * df * _norm_cdf(d2)
    return strike * df * _norm_cdf(-d2) - spot * _norm_cdf(-d1)


def bs_delta(
    spot: float,
    strike: float,
    tte_years: float,
    sigma: float,
    is_call: bool,
    r: float = DEFAULT_R,
) -> float:
    """Black-Scholes Delta in [-1, 1]."""
    if tte_years <= 1e-8 or sigma <= 1e-8:
        if is_call:
            return 1.0 if spot > strike else 0.0
        return -1.0 if spot < strike else 0.0
    sqrt_t = math.sqrt(tte_years)
    d1 = (math.log(spot / strike) + (r + 0.5 * sigma * sigma) * tte_years) / (sigma * sqrt_t)
    cdf_d1 = _norm_cdf(d1)
    return cdf_d1 if is_call else (cdf_d1 - 1.0)


def bs_vega(
    spot: float,
    strike: float,
    tte_years: float,
    sigma: float,
    r: float = DEFAULT_R,
) -> float:
    """Black-Scholes Vega (dPrice / dSigma)."""
    if tte_years <= 1e-8 or sigma <= 1e-8:
        return 0.0
    sqrt_t = math.sqrt(tte_years)
    d1 = (math.log(spot / strike) + (r + 0.5 * sigma * sigma) * tte_years) / (sigma * sqrt_t)
    return spot * sqrt_t * _norm_pdf(d1)


def solve_iv(
    market_price: float,
    spot: float,
    strike: float,
    tte_years: float,
    is_call: bool,
    r: float = DEFAULT_R,
) -> float | None:
    """Solve Black-Scholes implied volatility using safeguarded Newton-Raphson + bisection."""
    if market_price <= 0.0 or spot <= 0.0 or strike <= 0.0 or tte_years <= 1e-8:
        return None
    df = math.exp(-r * tte_years)
    intrinsic = max(0.0, (spot - strike * df) if is_call else (strike * df - spot))
    if market_price <= intrinsic + 1e-4:
        return 0.05

    lo, hi = 1e-4, 5.0
    f_lo = bs_price(spot, strike, tte_years, lo, is_call, r) - market_price
    f_hi = bs_price(spot, strike, tte_years, hi, is_call, r) - market_price
    if f_lo * f_hi > 0:
        return None

    sigma = 0.20
    for _ in range(50):
        px = bs_price(spot, strike, tte_years, sigma, is_call, r)
        diff = px - market_price
        if abs(diff) < 1e-5:
            return sigma
        if diff < 0:
            lo = max(lo, sigma)
        else:
            hi = min(hi, sigma)
        vega = bs_vega(spot, strike, tte_years, sigma, r)
        if vega > 1e-8:
            cand = sigma - diff / vega
            if lo < cand < hi:
                sigma = cand
                continue
        sigma = 0.5 * (lo + hi)
    return sigma
