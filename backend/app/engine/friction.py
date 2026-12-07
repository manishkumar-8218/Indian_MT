from dataclasses import dataclass


@dataclass(frozen=True)
class FrictionConfig:
    enabled: bool = True
    brokerage_per_order_paise: int = 2000  # ₹20 flat discount brokerage
    stt_options_sell_bps: float = 15.0  # 0.15% on sell premium
    stt_futures_sell_bps: float = 2.0   # 0.02% on sell value
    stt_equity_intraday_sell_bps: float = 2.5  # 0.025%
    exchange_txn_options_bps: float = 3.503  # ~0.03503% NSE options premium
    exchange_txn_equity_bps: float = 0.297   # ~0.00297% NSE equity
    stamp_duty_buy_bps: float = 0.3     # 0.003% on buy side
    sebi_turnover_bps: float = 0.01     # ₹10 per crore
    gst_rate: float = 0.18              # 18% GST on (brokerage + exchange + SEBI)
    slippage_mode: str = "fixed_points" # "none" | "fixed_points" | "pct"
    slippage_points: float = 0.35       # e.g. 0.35 option pts per fill
    slippage_pct: float = 0.25          # e.g. 0.25% of premium
    expiry_slippage_multiplier: float = 1.5


def apply_slippage_paise(
    price_paise: int,
    side: str,
    cfg: FrictionConfig,
    is_expiry_day: bool = False,
) -> int:
    """Adjust execution price adversely by slippage."""
    if not cfg.enabled or cfg.slippage_mode == "none":
        return price_paise
    mult = cfg.expiry_slippage_multiplier if is_expiry_day else 1.0
    if cfg.slippage_mode == "pct":
        slip = int(round(price_paise * (cfg.slippage_pct / 100.0) * mult))
    else:
        slip = int(round(cfg.slippage_points * 100.0 * mult))
    if side.upper() == "BUY":
        return price_paise + slip
    return max(5, price_paise - slip)


def calculate_roundtrip_charges_paise(
    *,
    buy_price_paise: int,
    sell_price_paise: int,
    qty: int,
    cfg: FrictionConfig,
    segment: str = "NSE_FO_OPT",
) -> dict[str, int]:
    """Compute exact Indian statutory charges & brokerage in integer paise."""
    if not cfg.enabled or qty <= 0:
        return {
            "brokerage_paise": 0,
            "stt_paise": 0,
            "exchange_paise": 0,
            "stamp_paise": 0,
            "sebi_paise": 0,
            "gst_paise": 0,
            "total_charges_paise": 0,
        }

    buy_val = buy_price_paise * qty
    sell_val = sell_price_paise * qty
    total_val = buy_val + sell_val

    brokerage = cfg.brokerage_per_order_paise * 2
    if segment == "NSE_FO_OPT":
        stt_bps = cfg.stt_options_sell_bps
        exch_bps = cfg.exchange_txn_options_bps
    elif segment == "NSE_FO_FUT":
        stt_bps = cfg.stt_futures_sell_bps
        exch_bps = 0.173
    else:
        stt_bps = cfg.stt_equity_intraday_sell_bps
        exch_bps = cfg.exchange_txn_equity_bps

    # 1 bps = 1 / 10_000
    stt = int(round(sell_val * (stt_bps / 10_000.0)))
    exchange = int(round(total_val * (exch_bps / 10_000.0)))
    stamp = int(round(buy_val * (cfg.stamp_duty_buy_bps / 10_000.0)))
    sebi = int(round(total_val * (cfg.sebi_turnover_bps / 10_000.0)))
    gst = int(round((brokerage + exchange + sebi) * cfg.gst_rate))
    total = brokerage + stt + exchange + stamp + sebi + gst
    return {
        "brokerage_paise": brokerage,
        "stt_paise": stt,
        "exchange_paise": exchange,
        "stamp_paise": stamp,
        "sebi_paise": sebi,
        "gst_paise": gst,
        "total_charges_paise": total,
    }
