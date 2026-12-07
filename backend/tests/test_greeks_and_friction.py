import math
import pytest

from app.engine.greeks import bs_price, bs_delta, solve_iv
from app.engine.friction import FrictionConfig, calculate_roundtrip_charges_paise


def test_black_scholes_price_delta_and_iv_roundtrip():
    spot = 24000.0
    strike = 24000.0
    tte = 7.0 / 365.0
    sigma = 0.16
    r = 0.065

    call_px = bs_price(spot, strike, tte, sigma, is_call=True, r=r)
    put_px = bs_price(spot, strike, tte, sigma, is_call=False, r=r)
    assert call_px > 150.0 and put_px > 120.0

    # Put-Call Parity: C - P = S - K * e^(-rT)
    parity_diff = (call_px - put_px) - (spot - strike * math.exp(-r * tte))
    assert abs(parity_diff) < 1e-6

    delta_c = bs_delta(spot, strike, tte, sigma, is_call=True, r=r)
    delta_p = bs_delta(spot, strike, tte, sigma, is_call=False, r=r)
    assert 0.48 < delta_c < 0.60
    assert abs((delta_c - delta_p) - 1.0) < 1e-6

    recovered_iv = solve_iv(call_px, spot, strike, tte, is_call=True, r=r)
    assert recovered_iv is not None
    assert abs(recovered_iv - sigma) < 1e-4


def test_indian_statutory_friction_calculation_matches_nfo_rules():
    # 1 lot NIFTY (25 qty), Buy @ ₹100 (10000 paise), Sell @ ₹110 (11000 paise)
    cfg = FrictionConfig(brokerage_per_order_paise=2000, slippage_points=0.0)
    res = calculate_roundtrip_charges_paise(
        buy_price_paise=10000,
        sell_price_paise=11000,
        qty=25,
        cfg=cfg,
        segment="NSE_FO_OPT",
    )
    # Brokerage: ₹40 = 4000 paise
    assert res["brokerage_paise"] == 4000
    # Sell turnover = 25 * ₹110 = ₹2750 = 275000 paise; 0.15% STT = ₹4.125 -> 413 paise
    assert 410 <= res["stt_paise"] <= 415
    # Exchange: 0.03503% * ₹5250 = ₹1.839 -> 184 paise
    assert 180 <= res["exchange_paise"] <= 190
    # Stamp duty: 0.003% * ₹2500 = ₹0.075 -> 8 paise
    assert 7 <= res["stamp_paise"] <= 8
    # GST: 18% of (4000 + 184 + 1) ≈ 753 paise
    assert 750 <= res["gst_paise"] <= 760
    assert res["total_charges_paise"] == (
        res["brokerage_paise"]
        + res["stt_paise"]
        + res["exchange_paise"]
        + res["stamp_paise"]
        + res["sebi_paise"]
        + res["gst_paise"]
    )
