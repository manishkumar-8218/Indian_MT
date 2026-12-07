from dataclasses import dataclass, field
from datetime import date, datetime, time
import math
from typing import Any
from zoneinfo import ZoneInfo
import numpy as np
import polars as pl

from app.engine.friction import (
    FrictionConfig,
    apply_slippage_paise,
    calculate_roundtrip_charges_paise,
)
from app.engine.greeks import bs_delta, solve_iv
from app.engine.strategy_spec import LegActionOnExit, LegSpec, RiskRule, StrategySpec

IST = ZoneInfo("Asia/Kolkata")


def _hhmm_to_minutes(hhmm: str) -> int:
    h, m = map(int, hhmm.split(":"))
    return h * 60 + m


def _ts_to_ist_dt(ts_utc_us: int) -> datetime:
    return datetime.fromtimestamp(ts_utc_us / 1_000_000.0, tz=IST)


def _fmt_ist(ts_utc_us: int) -> str:
    return _ts_to_ist_dt(ts_utc_us).strftime("%Y-%m-%d %H:%M")


@dataclass
class _LegRuntime:
    spec: LegSpec
    state: str = "WAITING_ENTRY"  # WAITING_TRIGGER | WAITING_ENTRY | WAITING_WT | OPEN | WAITING_RE_COST | WAITING_RE_MOM | CLOSED_DONE
    strike_paise: int = 0
    expiry: date | None = None
    option_type_i8: int = 1
    wt_ref_paise: int = 0
    entry_ts_us: int = 0
    entry_spot_paise: int = 0
    entry_delta: float = 0.0
    entry_price_paise: int = 0
    raw_entry_paise: int = 0
    current_sl_paise: int | None = None
    current_target_paise: int | None = None
    last_trail_anchor_paise: int = 0
    max_profit_paise: int = 0
    max_profit_ts_us: int = 0
    max_loss_paise: int = 0
    max_loss_ts_us: int = 0
    reentry_count: int = 0
    reexec_count: int = 0
    entry_reason: str = "INITIAL"
    trigger_note: str = ""
    realized_gross_paise: int = 0
    realized_charges_paise: int = 0


def _compute_option_delta(
    spot_rs: float,
    strike_p: int,
    bar: dict[str, Any],
    opt_i8: int,
    bar_dt: datetime,
) -> float:
    exp_d: date = bar["expiry"]
    exp_dt = datetime.combine(exp_d, time(15, 30), tzinfo=IST)
    tte = max((exp_dt - bar_dt).total_seconds() / (365.0 * 86400.0), 1.0 / (365.0 * 24.0))
    iv_bps = bar.get("iv_bps", -1)
    if iv_bps and iv_bps > 0:
        sigma = iv_bps / 10000.0
    else:
        mkt_px = bar["close_paise"] / 100.0
        sigma = solve_iv(mkt_px, spot_rs, strike_p / 100.0, tte, opt_i8 == 1) or 0.16
    return bs_delta(spot_rs, strike_p / 100.0, tte, sigma, opt_i8 == 1)


def _calc_threshold_price(entry_px: int, side: str, rule: RiskRule, is_sl: bool) -> int | None:
    if rule.mode not in ("PCT", "POINTS") or rule.value <= 0:
        return None
    delta = int(round(entry_px * (rule.value / 100.0))) if rule.mode == "PCT" else int(round(rule.value * 100.0))
    if is_sl:
        return (entry_px + delta) if side == "SELL" else max(5, entry_px - delta)
    return max(5, entry_px - delta) if side == "SELL" else (entry_px + delta)


def _select_contract(
    leg: LegSpec,
    spot_paise: int,
    chain: dict[tuple[int, int], dict[str, Any]],
    strike_step: int,
    bar_dt: datetime,
) -> tuple[int, dict[str, Any], str] | None:
    """Resolve contract strike & bar matching dynamic rule, returning `(strike_paise, bar, note)`."""
    opt_i8 = 1 if leg.option_type == "CE" else -1
    candidates = [(k[0], v) for k, v in chain.items() if k[1] == opt_i8 and v["close_paise"] > 0]
    if not candidates:
        return None

    spot_rs = spot_paise / 100.0
    atm = int(round(spot_rs / strike_step) * strike_step) * 100

    if leg.strike_mode == "ATM_OFFSET":
        step_paise = strike_step * 100
        target_strike = atm + int(round(leg.strike_value)) * step_paise
        k, v = min(candidates, key=lambda kv: abs(kv[0] - target_strike))
        return k, v, f"ATM({atm // 100}) {leg.strike_value:+.0f} steps"

    if leg.strike_mode == "EXACT_STRIKE":
        target_strike = int(round(leg.strike_value * 100.0))
        exact = next(((k, v) for k, v in candidates if k == target_strike), None)
        if exact is None:
            return None
        k, v = exact
        return k, v, f"Exact {leg.strike_value:.0f}"

    if leg.strike_mode == "CLOSEST_PREMIUM":
        target_paise = int(round(leg.strike_value * 100.0))
        k, v = min(candidates, key=lambda kv: abs(kv[1]["close_paise"] - target_paise))
        return k, v, f"Prem~₹{leg.strike_value:.1f}"

    if leg.strike_mode == "PREMIUM_GTE":
        target_paise = int(round(leg.strike_value * 100.0))
        eligible = [kv for kv in candidates if kv[1]["close_paise"] >= target_paise]
        if not eligible:
            return None
        k, v = min(eligible, key=lambda kv: abs(kv[1]["close_paise"] - target_paise))
        return k, v, f"Prem>=₹{leg.strike_value:.1f}"

    if leg.strike_mode == "PREMIUM_LTE":
        target_paise = int(round(leg.strike_value * 100.0))
        eligible = [kv for kv in candidates if kv[1]["close_paise"] <= target_paise]
        if not eligible:
            return None
        k, v = min(eligible, key=lambda kv: abs(kv[1]["close_paise"] - target_paise))
        return k, v, f"Prem<=₹{leg.strike_value:.1f}"

    if leg.strike_mode == "STRADDLE_WIDTH":
        ce_atm = chain.get((atm, 1))
        pe_atm = chain.get((atm, -1))
        if ce_atm and pe_atm:
            straddle_rs = (ce_atm["close_paise"] + pe_atm["close_paise"]) / 100.0
            offset = leg.strike_value * straddle_rs * 100.0
            target_strike = atm + (offset if opt_i8 == 1 else -offset)
            pool = candidates
            if leg.straddle_rounding == "OUTWARD":
                outward = [kv for kv in candidates if (kv[0] >= target_strike if opt_i8 == 1 else kv[0] <= target_strike)]
                if outward:
                    pool = outward
            k, v = min(pool, key=lambda kv: abs(kv[0] - target_strike))
            return k, v, f"Straddle ₹{straddle_rs:.1f}×{leg.strike_value:.2g} ({leg.straddle_rounding})"
        k, v = min(candidates, key=lambda kv: abs(kv[0] - atm))
        return k, v, "Straddle fallback ATM"

    if leg.strike_mode == "STRADDLE_PREMIUM":
        ce_atm = chain.get((atm, 1))
        pe_atm = chain.get((atm, -1))
        if ce_atm and pe_atm:
            target_paise = int(round((ce_atm["close_paise"] + pe_atm["close_paise"]) * max(0.0, leg.strike_value)))
            k, v = min(candidates, key=lambda kv: abs(kv[1]["close_paise"] - target_paise))
            return k, v, f"Premium≈{leg.strike_value:.2g}×ATM straddle (₹{target_paise / 100:.1f})"
        return None

    if leg.strike_mode == "STRANGLE_WIDTH":
        pct = abs(leg.strike_value) / 100.0
        target_strike = spot_paise * (1.0 + pct if opt_i8 == 1 else 1.0 - pct)
        k, v = min(candidates, key=lambda kv: abs(kv[0] - target_strike))
        return k, v, f"Strangle {leg.strike_value:.2f}% OTM"

    if leg.strike_mode == "SPOT_PERCENT_OFFSET":
        target_strike = spot_paise * (1.0 + (leg.strike_value / 100.0) * opt_i8)
        k, v = min(candidates, key=lambda kv: abs(kv[0] - target_strike))
        side = "OTM" if leg.strike_value > 0 else "ITM" if leg.strike_value < 0 else "ATM"
        return k, v, f"{abs(leg.strike_value):.2f}% {side}"

    if leg.strike_mode == "TARGET_DELTA":
        target_abs_delta = abs(leg.strike_value)
        best = None
        best_diff = 999.0
        for strike_p, row in candidates:
            d = abs(_compute_option_delta(spot_rs, strike_p, row, opt_i8, bar_dt))
            diff = abs(d - target_abs_delta)
            if diff < best_diff:
                best_diff = diff
                best = (strike_p, row)
        if best:
            return best[0], best[1], f"Delta~{target_abs_delta:.2f}"

    if leg.strike_mode == "TARGET_DELTA_RANGE":
        low = min(abs(leg.strike_value), abs(leg.strike_value_max or leg.strike_value))
        high = max(abs(leg.strike_value), abs(leg.strike_value_max or leg.strike_value))
        in_range = [
            (strike_p, row, abs(_compute_option_delta(spot_rs, strike_p, row, opt_i8, bar_dt)))
            for strike_p, row in candidates
        ]
        in_range = [candidate for candidate in in_range if low <= candidate[2] <= high]
        if in_range:
            chosen = min(in_range, key=lambda candidate: candidate[2]) if leg.side == "BUY" else max(in_range, key=lambda candidate: candidate[2])
            return chosen[0], chosen[1], f"Delta range {low:.2f}–{high:.2f}"
        return None

    k, v = candidates[0]
    return k, v, "Fallback"


def _select_expiry(expiries: list[date], expiry_selector: str) -> date | None:
    if not expiries:
        return None
    if expiry_selector == "WEEKLY_1" and len(expiries) > 1:
        return expiries[1]
    if expiry_selector == "MONTHLY_0":
        return expiries[-1]
    return expiries[0]


class StrategySessionVM:
    """Deterministic 1-minute Options Strategy State Machine (shared core for Backtest & DAG)."""

    def __init__(
        self,
        spec: StrategySpec,
        friction: FrictionConfig | None = None,
        active_on_start: bool = True,
    ) -> None:
        self.spec = spec
        self.friction = friction or FrictionConfig()
        self.active = active_on_start
        self.active_on_start = active_on_start
        self.entry_min = _hhmm_to_minutes(spec.entry_time)
        self.exit_min = _hhmm_to_minutes(spec.exit_time)
        self.current_day: date | None = None
        self.day_open_spot_paise: int = 0
        self.legs: list[_LegRuntime] = []
        self.combined_entry_sum: int = 0
        self.combined_sl_hit: bool = False
        self.combined_target_hit: bool = False
        self.combined_best_mtm_paise: int = 0
        self.combined_worst_mtm_paise: int = 0
        self.combined_locked_mtm_paise: int | None = None
        self.day_trade_count: int = 0
        self.day_exit_reasons: set[str] = set()
        self.day_expiry: date | None = None
        self.day_close_spot_paise: int = 0
        self.trades: list[dict[str, Any]] = []
        self.equity_curve: list[dict[str, Any]] = []
        self.daily_summary: dict[date, dict[str, Any]] = {}
        self.cumulative_net_paise: int = 0
        self.spot_closes: list[int] = []
        self.spot_vwap_pv: int = 0
        self.spot_vwap_volume: int = 0
        self.spot_ema20_paise: int | None = None
        self.orb_high_paise: int | None = None
        self.orb_low_paise: int | None = None
        self.spot_bar_count: int = 0
        self.indicator_values: dict[str, int | None] = {}
        self.previous_indicator_values: dict[str, int | None] = {}
        self.previous_spot_paise: int = 0

    def activate(self) -> None:
        if not self.active:
            self.active = True
            self._init_legs()

    def _init_legs(self) -> None:
        self.legs = []
        for leg in self.spec.legs:
            init_state = "WAITING_ENTRY" if leg.activation.mode == "ON_START" else "WAITING_TRIGGER"
            self.legs.append(_LegRuntime(spec=leg, state=init_state))

    def _finalize_current_day(self) -> None:
        if self.current_day is None or self.day_expiry is None:
            return
        if self.day_trade_count == 0 and not self.day_exit_reasons:
            return
        day_trades = [t for t in self.trades if t["entry_time_ist"].startswith(self.current_day.isoformat())]
        gross = sum(t["gross_paise"] for t in day_trades)
        charges = sum(t["charges_paise"] for t in day_trades)
        net = sum(t["net_paise"] for t in day_trades)
        self.daily_summary[self.current_day] = {
            "date": self.current_day.isoformat(),
            "expiry": self.day_expiry.isoformat() if self.day_expiry else "",
            "is_expiry_day": self.current_day == self.day_expiry,
            "open_spot_paise": self.day_open_spot_paise,
            "close_spot_paise": self.day_close_spot_paise,
            "trades": len(day_trades),
            "gross_paise": gross,
            "charges_paise": charges,
            "net_paise": net,
            "max_profit_paise": self.combined_best_mtm_paise,
            "max_loss_paise": self.combined_worst_mtm_paise,
            "exit_reasons": sorted({t["exit_reason"] for t in day_trades}),
        }

    def _reset_day(self, day: date, spot_paise: int) -> None:
        self._finalize_current_day()
        self.current_day = day
        self.active = self.active_on_start
        self.day_open_spot_paise = spot_paise
        self.day_close_spot_paise = spot_paise
        self.day_expiry = None
        self.combined_entry_sum = 0
        self.combined_sl_hit = False
        self.combined_target_hit = False
        self.combined_best_mtm_paise = 0
        self.combined_worst_mtm_paise = 0
        self.combined_locked_mtm_paise = None
        self.day_trade_count = 0
        self.day_exit_reasons = set()
        self.spot_closes = []
        self.spot_vwap_pv = 0
        self.spot_vwap_volume = 0
        self.spot_ema20_paise = None
        self.orb_high_paise = None
        self.orb_low_paise = None
        self.spot_bar_count = 0
        self.indicator_values = {}
        self.previous_indicator_values = {}
        self.previous_spot_paise = spot_paise
        if self.active:
            self._init_legs()
        else:
            self.legs = []

    def _open_leg(
        self,
        rt: _LegRuntime,
        strike_p: int,
        bar: dict[str, Any],
        ts: int,
        spot_paise: int,
        bar_dt: datetime,
        reason: str,
        note: str,
        is_expiry: bool,
    ) -> None:
        raw_px = int(bar["close_paise"])
        fill_px = apply_slippage_paise(raw_px, rt.spec.side, self.friction, is_expiry_day=is_expiry)
        rt.state = "OPEN"
        rt.strike_paise = strike_p
        rt.expiry = bar["expiry"]
        rt.option_type_i8 = int(bar["option_type"])
        rt.entry_ts_us = ts
        rt.entry_spot_paise = spot_paise
        rt.raw_entry_paise = raw_px
        rt.entry_price_paise = fill_px
        rt.last_trail_anchor_paise = fill_px
        rt.max_profit_paise = 0
        rt.max_profit_ts_us = ts
        rt.max_loss_paise = 0
        rt.max_loss_ts_us = ts
        rt.entry_reason = reason
        rt.trigger_note = note
        if rt.spec.sl.mode == "DELTA" or rt.spec.target.mode == "DELTA":
            rt.entry_delta = _compute_option_delta(spot_paise / 100.0, strike_p, bar, rt.option_type_i8, bar_dt)
        else:
            rt.entry_delta = 0.0
        rt.current_sl_paise = _calc_threshold_price(fill_px, rt.spec.side, rt.spec.sl, is_sl=True)
        rt.current_target_paise = _calc_threshold_price(fill_px, rt.spec.side, rt.spec.target, is_sl=False)

    def _close_leg(
        self,
        rt: _LegRuntime,
        raw_exit_px: int,
        ts: int,
        spot_paise: int,
        reason: str,
        is_expiry: bool,
    ) -> None:
        exit_side = "BUY" if rt.spec.side == "SELL" else "SELL"
        fill_exit = apply_slippage_paise(raw_exit_px, exit_side, self.friction, is_expiry_day=is_expiry)
        qty = rt.spec.lots * self.spec.lot_size
        if rt.spec.side == "SELL":
            gross = (rt.entry_price_paise - fill_exit) * qty
            buy_px, sell_px = fill_exit, rt.entry_price_paise
        else:
            gross = (fill_exit - rt.entry_price_paise) * qty
            buy_px, sell_px = rt.entry_price_paise, fill_exit

        charges = calculate_roundtrip_charges_paise(
            buy_price_paise=buy_px,
            sell_price_paise=sell_px,
            qty=qty,
            cfg=self.friction,
            segment="NSE_FO_OPT",
        )
        net = gross - charges["total_charges_paise"]
        rt.realized_gross_paise += gross
        rt.realized_charges_paise += charges["total_charges_paise"]
        self.cumulative_net_paise += net
        self.day_trade_count += 1
        self.day_exit_reasons.add(reason)

        self.trades.append({
            "strategy_id": self.spec.id,
            "leg_id": rt.spec.id,
            "side": rt.spec.side,
            "option_type": rt.spec.option_type,
            "strike_paise": rt.strike_paise,
            "expiry": rt.expiry.isoformat() if rt.expiry else "",
            "qty": qty,
            "entry_ts_us": rt.entry_ts_us,
            "exit_ts_us": ts,
            "entry_time_ist": _fmt_ist(rt.entry_ts_us),
            "exit_time_ist": _fmt_ist(ts),
            "entry_spot_paise": rt.entry_spot_paise,
            "exit_spot_paise": spot_paise,
            "entry_paise": rt.entry_price_paise,
            "exit_paise": fill_exit,
            "gross_paise": gross,
            "charges_paise": charges["total_charges_paise"],
            "net_paise": net,
            "max_profit_paise": max(rt.max_profit_paise, gross),
            "max_profit_time_ist": _fmt_ist(rt.max_profit_ts_us or ts),
            "max_loss_paise": min(rt.max_loss_paise, gross),
            "max_loss_time_ist": _fmt_ist(rt.max_loss_ts_us or ts),
            "entry_reason": rt.entry_reason,
            "exit_reason": reason,
            "trigger_note": rt.trigger_note,
        })

    def _leg_mtm(self, rt: _LegRuntime, mark_px: int) -> int:
        qty = rt.spec.lots * self.spec.lot_size
        if rt.spec.side == "SELL":
            return (rt.entry_price_paise - mark_px) * qty
        return (mark_px - rt.entry_price_paise) * qty

    def _update_excursions(self, rt: _LegRuntime, hi: int, lo: int, ts: int) -> None:
        best_mtm = self._leg_mtm(rt, lo if rt.spec.side == "SELL" else hi)
        worst_mtm = self._leg_mtm(rt, hi if rt.spec.side == "SELL" else lo)
        if best_mtm > rt.max_profit_paise:
            rt.max_profit_paise = best_mtm
            rt.max_profit_ts_us = ts
        if worst_mtm < rt.max_loss_paise:
            rt.max_loss_paise = worst_mtm
            rt.max_loss_ts_us = ts

    def _check_sl_target(
        self,
        rt: _LegRuntime,
        hi: int,
        lo: int,
        cl: int,
        spot_paise: int,
        bar: dict[str, Any],
        dt: datetime,
    ) -> tuple[bool, bool, str, int]:
        """Evaluate leg SL and Target across PCT, POINTS, SPOT_POINTS, DELTA, and MTM_PAISE."""
        sl_rule = rt.spec.sl
        tgt_rule = rt.spec.target
        is_ce = rt.option_type_i8 == 1
        cur_mtm = self._leg_mtm(rt, cl)

        # 1. Stop Loss checks
        if rt.current_sl_paise is not None:
            if (rt.spec.side == "SELL" and hi >= rt.current_sl_paise) or (
                rt.spec.side == "BUY" and lo <= rt.current_sl_paise
            ):
                return True, False, "SL", rt.current_sl_paise
        elif sl_rule.mode == "SPOT_POINTS" and sl_rule.value > 0:
            delta_spot = int(round(sl_rule.value * 100.0))
            hurts_up = (rt.spec.side == "SELL" and is_ce) or (rt.spec.side == "BUY" and not is_ce)
            if (hurts_up and spot_paise >= rt.entry_spot_paise + delta_spot) or (
                not hurts_up and spot_paise <= rt.entry_spot_paise - delta_spot
            ):
                return True, False, "SL_SPOT", cl
        elif sl_rule.mode == "DELTA" and sl_rule.value > 0:
            cur_d = abs(_compute_option_delta(spot_paise / 100.0, rt.strike_paise, bar, rt.option_type_i8, dt))
            if (rt.spec.side == "SELL" and cur_d >= sl_rule.value) or (
                rt.spec.side == "BUY" and cur_d <= sl_rule.value
            ):
                return True, False, "SL_DELTA", cl
        elif sl_rule.mode == "MTM_PAISE" and sl_rule.value > 0 and cur_mtm <= -abs(sl_rule.value):
            return True, False, "SL_MTM", cl

        # 2. Target checks
        if rt.current_target_paise is not None:
            if (rt.spec.side == "SELL" and lo <= rt.current_target_paise) or (
                rt.spec.side == "BUY" and hi >= rt.current_target_paise
            ):
                return False, True, "TARGET", rt.current_target_paise
        elif tgt_rule.mode == "SPOT_POINTS" and tgt_rule.value > 0:
            delta_spot = int(round(tgt_rule.value * 100.0))
            helps_down = (rt.spec.side == "SELL" and is_ce) or (rt.spec.side == "BUY" and not is_ce)
            if (helps_down and spot_paise <= rt.entry_spot_paise - delta_spot) or (
                not helps_down and spot_paise >= rt.entry_spot_paise + delta_spot
            ):
                return False, True, "TARGET_SPOT", cl
        elif tgt_rule.mode == "DELTA" and tgt_rule.value > 0:
            cur_d = abs(_compute_option_delta(spot_paise / 100.0, rt.strike_paise, bar, rt.option_type_i8, dt))
            if (rt.spec.side == "SELL" and cur_d <= tgt_rule.value) or (
                rt.spec.side == "BUY" and cur_d >= tgt_rule.value
            ):
                return False, True, "TARGET_DELTA", cl
        elif tgt_rule.mode == "MTM_PAISE" and tgt_rule.value > 0 and cur_mtm >= abs(tgt_rule.value):
            return False, True, "TARGET_MTM", cl

        return False, False, "", cl

    def _apply_linked_exit_actions(
        self,
        action: LegActionOnExit,
        chains_by_expiry: dict[date, dict[tuple[int, int], dict[str, Any]]],
        ts_utc_us: int,
        spot_paise: int,
        current_day: date,
        src_leg_id: str,
    ) -> None:
        if action.move_sl_to_cost_leg_ids:
            targets = set(action.move_sl_to_cost_leg_ids)
            for other in self.legs:
                if other.spec.id in targets and other.state == "OPEN":
                    other.current_sl_paise = other.entry_price_paise
        if action.square_off_leg_ids:
            targets = set(action.square_off_leg_ids)
            for other in self.legs:
                if other.spec.id in targets and other.state == "OPEN":
                    chain = chains_by_expiry.get(other.expiry, {}) if other.expiry else {}
                    b = chain.get((other.strike_paise, other.option_type_i8))
                    px = int(b["close_paise"]) if b else other.entry_price_paise
                    self._close_leg(other, px, ts_utc_us, spot_paise, f"LINKED_SQOFF({src_leg_id})", other.expiry == current_day)
                    other.state = "CLOSED_DONE"

    def _day_allowed(self, day: date, chain_expiry: date | None) -> bool:
        if self.spec.day_filter == "EXPIRY_ONLY":
            return chain_expiry is not None and chain_expiry == day
        if self.spec.day_filter == "DTE_0_1":
            return chain_expiry is not None and 0 <= (chain_expiry - day).days <= 1
        return day.weekday() in self.spec.active_weekdays

    def _update_spot_indicators(self, spot_paise: int, spot_bar: dict[str, Any] | None, mins: int) -> None:
        self.previous_indicator_values = self.indicator_values.copy()
        bar = spot_bar or {}
        high = int(bar.get("high_paise") or spot_paise)
        low = int(bar.get("low_paise") or spot_paise)
        volume = max(0, int(bar.get("volume") or 0))
        self.spot_bar_count += 1
        self.spot_closes.append(spot_paise)
        if len(self.spot_closes) > 20:
            self.spot_closes.pop(0)
        alpha_num = 2
        alpha_den = 21
        self.spot_ema20_paise = spot_paise if self.spot_ema20_paise is None else (spot_paise * alpha_num + self.spot_ema20_paise * (alpha_den - alpha_num)) // alpha_den
        typical_paise = (high + low + spot_paise) // 3
        self.spot_vwap_pv += typical_paise * volume
        self.spot_vwap_volume += volume
        if 9 * 60 + 15 <= mins < 9 * 60 + 30:
            self.orb_high_paise = high if self.orb_high_paise is None else max(self.orb_high_paise, high)
            self.orb_low_paise = low if self.orb_low_paise is None else min(self.orb_low_paise, low)
        self.indicator_values = {
            "VWAP": self.spot_vwap_pv // self.spot_vwap_volume if self.spot_vwap_volume > 0 else None,
            "EMA20": self.spot_ema20_paise,
            "SMA20": sum(self.spot_closes) // 20 if len(self.spot_closes) == 20 else None,
            "ORB_HIGH": self.orb_high_paise,
            "ORB_LOW": self.orb_low_paise,
        }

    def on_bar(
        self,
        ts_utc_us: int,
        spot_paise: int,
        opt_rows_by_ts: dict[int, list[dict[str, Any]]],
        spot_bar: dict[str, Any] | None = None,
    ) -> list[str]:
        """Process one 1-minute bar; returns list of emitted events for DAG transitions."""
        events: list[str] = []
        dt = _ts_to_ist_dt(ts_utc_us)
        day = dt.date()
        if day != self.current_day:
            self._reset_day(day, spot_paise)
        previous_spot = self.day_close_spot_paise
        self.day_close_spot_paise = spot_paise
        self.previous_spot_paise = previous_spot
        mins = dt.hour * 60 + dt.minute
        self._update_spot_indicators(spot_paise, spot_bar, mins)

        if not self.active:
            return events

        rows = opt_rows_by_ts.get(ts_utc_us, [])
        expiries = sorted({r["expiry"] for r in rows})
        if not expiries:
            return events
        chains_by_expiry: dict[date, dict[tuple[int, int], dict[str, Any]]] = {}
        for exp in expiries:
            chains_by_expiry[exp] = {
                (r["strike_paise"], int(r["option_type"])): r for r in rows if r["expiry"] == exp
            }
        primary_selector = self.spec.legs[0].expiry_selector if self.spec.legs else "WEEKLY_0"
        chain_exp = _select_expiry(expiries, primary_selector)
        chain = chains_by_expiry.get(chain_exp, {}) if chain_exp else {}
        if not chain:
            return events

        def chain_for_leg(rt: _LegRuntime) -> dict[tuple[int, int], dict[str, Any]]:
            expiry = rt.expiry or _select_expiry(expiries, rt.spec.expiry_selector)
            return chains_by_expiry.get(expiry, {}) if expiry else {}
        self.day_expiry = self.day_expiry or chain_exp
        if not self._day_allowed(day, chain_exp):
            return events

        # 1. Square-off all OPEN legs at exit_time
        if mins >= self.exit_min:
            for rt in self.legs:
                if rt.state == "OPEN":
                    b = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                    px = int(b["close_paise"]) if b else rt.entry_price_paise
                    self._close_leg(rt, px, ts_utc_us, spot_paise, "TIME_EXIT", rt.expiry == day)
                rt.state = "CLOSED_DONE"
            self.equity_curve.append({"ts_utc_us": ts_utc_us, "net_paise": self.cumulative_net_paise})
            return events

        if mins < self.entry_min:
            return events

        # 2. Check OPEN legs for excursions, SL, Target, Trail, and linked leg reactions
        leg_events: set[tuple[str, str]] = set()
        any_sl_hit_this_bar = False
        for rt in self.legs:
            if rt.state != "OPEN":
                continue
            leg_chain = chain_for_leg(rt)
            b = leg_chain.get((rt.strike_paise, rt.option_type_i8))
            if not b:
                continue
            hi, lo, cl = int(b["high_paise"]), int(b["low_paise"]), int(b["close_paise"])
            self._update_excursions(rt, hi, lo, ts_utc_us)

            sl_hit, tgt_hit, exit_label, exit_px = self._check_sl_target(rt, hi, lo, cl, spot_paise, b, dt)
            if sl_hit:
                self._close_leg(rt, exit_px, ts_utc_us, spot_paise, exit_label, rt.expiry == day)
                events.append("ON_LEG_SL")
                events.append(f"ON_LEG_SL:{rt.spec.id}")
                leg_events.add((rt.spec.id, "ON_LEG_SL"))
                any_sl_hit_this_bar = True
                self._apply_linked_exit_actions(rt.spec.on_sl_action, chains_by_expiry, ts_utc_us, spot_paise, day, rt.spec.id)

                if rt.spec.re_entry.mode != "NONE" and rt.reentry_count < rt.spec.re_entry.max_count:
                    rt.reentry_count += 1
                    if rt.spec.re_entry.mode == "RE_ASAP":
                        if rt.spec.re_execute_mode == "SAME_STRIKE":
                            same_b = leg_chain.get((rt.strike_paise, rt.option_type_i8))
                            if same_b:
                                self._open_leg(rt, rt.strike_paise, same_b, ts_utc_us, spot_paise, dt, "RE_EXECUTE", "Same strike re-exec", rt.expiry == day)
                                leg_events.add((rt.spec.id, "ON_LEG_ENTRY"))
                        else:
                            sel = _select_contract(rt.spec, spot_paise, leg_chain, self.spec.strike_step, dt)
                            if sel:
                                self._open_leg(rt, sel[0], sel[1], ts_utc_us, spot_paise, dt, "RE_ASAP", sel[2], sel[1]["expiry"] == day)
                                leg_events.add((rt.spec.id, "ON_LEG_ENTRY"))
                    elif rt.spec.re_entry.mode == "RE_MOMENTUM":
                        rt.wt_ref_paise = cl
                        rt.state = "WAITING_RE_MOM"
                    else:
                        rt.state = "WAITING_RE_COST"
                else:
                    rt.state = "CLOSED_DONE"
                continue

            if tgt_hit:
                self._close_leg(rt, exit_px, ts_utc_us, spot_paise, exit_label, rt.expiry == day)
                events.append("ON_LEG_TARGET")
                events.append(f"ON_LEG_TARGET:{rt.spec.id}")
                leg_events.add((rt.spec.id, "ON_LEG_TARGET"))
                self._apply_linked_exit_actions(rt.spec.on_target_action, chains_by_expiry, ts_utc_us, spot_paise, day, rt.spec.id)

                if rt.reexec_count < rt.spec.re_execute_max:
                    rt.reexec_count += 1
                    if rt.spec.re_execute_mode == "SAME_STRIKE":
                        same_bar = leg_chain.get((rt.strike_paise, rt.option_type_i8))
                        sel = (rt.strike_paise, same_bar, "Same strike") if same_bar else None
                    else:
                        sel = _select_contract(rt.spec, spot_paise, leg_chain, self.spec.strike_step, dt)
                    if sel:
                        self._open_leg(rt, sel[0], sel[1], ts_utc_us, spot_paise, dt, "RE_EXECUTE", sel[2], sel[1]["expiry"] == day)
                        leg_events.add((rt.spec.id, "ON_LEG_ENTRY"))
                else:
                    rt.state = "CLOSED_DONE"
                continue

            # Update per-leg Trailing SL
            if rt.spec.trail.enabled and (rt.current_sl_paise is not None or rt.spec.trail.lock_at_paise is not None):
                if rt.current_sl_paise is not None and rt.spec.trail.step_value > 0:
                    step_p = (
                        int(round(rt.entry_price_paise * (rt.spec.trail.step_value / 100.0)))
                        if rt.spec.trail.mode == "PCT"
                        else int(round(rt.spec.trail.step_value * 100.0))
                    )
                    move_p = (
                        int(round(rt.entry_price_paise * (rt.spec.trail.move_value / 100.0)))
                        if rt.spec.trail.mode == "PCT"
                        else int(round(rt.spec.trail.move_value * 100.0))
                    )
                    if step_p > 0 and move_p > 0:
                        if rt.spec.side == "SELL" and (rt.last_trail_anchor_paise - cl) >= step_p:
                            steps = (rt.last_trail_anchor_paise - cl) // step_p
                            rt.last_trail_anchor_paise -= steps * step_p
                            rt.current_sl_paise = max(5, rt.current_sl_paise - steps * move_p)
                        elif rt.spec.side == "BUY" and (cl - rt.last_trail_anchor_paise) >= step_p:
                            steps = (cl - rt.last_trail_anchor_paise) // step_p
                            rt.last_trail_anchor_paise += steps * step_p
                            rt.current_sl_paise += steps * move_p

                trail = rt.spec.trail
                if trail.lock_at_paise is not None and trail.lock_profit_paise is not None and rt.max_profit_paise >= trail.lock_at_paise:
                    locked_profit = trail.lock_profit_paise
                    lock_step = int(round(trail.step_value * 100.0))
                    lock_move = int(round(trail.move_value * 100.0))
                    if lock_step > 0 and lock_move > 0:
                        extra = max(0, rt.max_profit_paise - trail.lock_at_paise)
                        locked_profit += (extra // lock_step) * lock_move
                    qty = max(1, rt.spec.lots * self.spec.lot_size)
                    locked_price = locked_profit // qty
                    protected_sl = max(5, rt.entry_price_paise - locked_price) if rt.spec.side == "SELL" else rt.entry_price_paise + locked_price
                    if rt.current_sl_paise is None:
                        rt.current_sl_paise = protected_sl
                    else:
                        rt.current_sl_paise = min(rt.current_sl_paise, protected_sl) if rt.spec.side == "SELL" else max(rt.current_sl_paise, protected_sl)

        if any_sl_hit_this_bar and self.spec.combined.move_opposite_sl_to_cost:
            for rt in self.legs:
                if rt.state == "OPEN":
                    rt.current_sl_paise = rt.entry_price_paise

        # 3. Compute current day gross MTM before trigger evaluations
        current_unrealized = 0
        for rt in self.legs:
            if rt.state == "OPEN":
                b = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                px = int(b["close_paise"]) if b else rt.entry_price_paise
                current_unrealized += self._leg_mtm(rt, px)
        realized_gross_today = sum(rt.realized_gross_paise for rt in self.legs)
        day_mtm_gross = realized_gross_today + current_unrealized

        # Activate WAITING_TRIGGER connected legs
        for rt in self.legs:
            if rt.state != "WAITING_TRIGGER":
                continue
            act = rt.spec.activation
            should_wake = False
            if act.mode in ("ON_LEG_SL", "ON_LEG_TARGET", "ON_LEG_ENTRY"):
                if act.source_leg_id:
                    should_wake = (act.source_leg_id, act.mode) in leg_events
                else:
                    should_wake = any(ev[1] == act.mode for ev in leg_events)
            elif act.mode == "ON_COMBINED_SL":
                should_wake = self.combined_sl_hit
            elif act.mode == "ON_TIME" and act.trigger_time:
                should_wake = mins >= _hhmm_to_minutes(act.trigger_time)
            elif act.mode == "ON_SPOT_MOVE" and act.threshold_value > 0:
                should_wake = abs(spot_paise - self.day_open_spot_paise) >= int(round(act.threshold_value * 100.0))
            elif act.mode == "ON_MTM_LE" and act.threshold_value > 0:
                should_wake = day_mtm_gross <= -abs(int(round(act.threshold_value * 100.0)))
            elif act.mode == "ON_INDICATOR":
                current_level = self.indicator_values.get(act.indicator)
                previous_level = self.previous_indicator_values.get(act.indicator)
                if current_level is not None:
                    if act.indicator_condition == "ABOVE":
                        should_wake = spot_paise > current_level
                    elif act.indicator_condition == "BELOW":
                        should_wake = spot_paise < current_level
                    elif act.indicator_condition == "CROSS_ABOVE" and previous_level is not None:
                        should_wake = self.previous_spot_paise <= previous_level and spot_paise > current_level
                    elif act.indicator_condition == "CROSS_BELOW" and previous_level is not None:
                        should_wake = self.previous_spot_paise >= previous_level and spot_paise < current_level

            if should_wake:
                rt.state = "WAITING_ENTRY"
                rt.trigger_note = f"Triggered by {act.mode}" + (f"({act.source_leg_id})" if act.source_leg_id else "")

        # 4. Handle WAITING_ENTRY, WAITING_WT, WAITING_RE_COST, WAITING_RE_MOM
        for rt in self.legs:
            if rt.state == "WAITING_ENTRY":
                leg_chain = chain_for_leg(rt)
                sel = _select_contract(rt.spec, spot_paise, leg_chain, self.spec.strike_step, dt)
                if not sel:
                    continue
                strike_p, bar, note = sel
                final_note = f"{rt.trigger_note + ' · ' if rt.trigger_note else ''}{note}"
                if rt.spec.wait_and_trade.enabled:
                    rt.strike_paise = strike_p
                    rt.expiry = bar["expiry"]
                    rt.option_type_i8 = int(bar["option_type"])
                    rt.wt_ref_paise = int(bar["close_paise"])
                    rt.trigger_note = final_note
                    rt.state = "WAITING_WT"
                else:
                    self._open_leg(rt, strike_p, bar, ts_utc_us, spot_paise, dt, "INITIAL", final_note, bar["expiry"] == day)
                    leg_events.add((rt.spec.id, "ON_LEG_ENTRY"))
            elif rt.state == "WAITING_WT":
                bar = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                if not bar:
                    continue
                cl = int(bar["close_paise"])
                wt = rt.spec.wait_and_trade
                delta = int(round(rt.wt_ref_paise * (wt.threshold / 100.0))) if wt.mode == "PCT" else int(round(wt.threshold * 100.0))
                triggered = (
                    (wt.direction == "UP" and cl >= rt.wt_ref_paise + delta)
                    or (wt.direction == "DOWN" and cl <= rt.wt_ref_paise - delta)
                    or (wt.direction == "ANY" and abs(cl - rt.wt_ref_paise) >= delta)
                )
                if triggered:
                    self._open_leg(rt, rt.strike_paise, bar, ts_utc_us, spot_paise, dt, "WAIT_AND_TRADE", rt.trigger_note, bar["expiry"] == day)
            elif rt.state == "WAITING_RE_COST":
                bar = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                if not bar:
                    continue
                cl = int(bar["close_paise"])
                if (rt.spec.side == "SELL" and cl <= rt.raw_entry_paise) or (
                    rt.spec.side == "BUY" and cl >= rt.raw_entry_paise
                ):
                    self._open_leg(rt, rt.strike_paise, bar, ts_utc_us, spot_paise, dt, "RE_COST", "Returned to original cost", bar["expiry"] == day)
            elif rt.state == "WAITING_RE_MOM":
                bar = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                if not bar:
                    continue
                cl = int(bar["close_paise"])
                pct = max(1.0, rt.spec.re_entry.momentum_pct or 10.0) / 100.0
                if (rt.spec.side == "SELL" and cl <= rt.wt_ref_paise * (1.0 - pct)) or (
                    rt.spec.side == "BUY" and cl >= rt.wt_ref_paise * (1.0 + pct)
                ):
                    self._open_leg(rt, rt.strike_paise, bar, ts_utc_us, spot_paise, dt, "RE_MOMENTUM", f"Momentum {pct*100:.0f}%", bar["expiry"] == day)

        # 5. Combined Strategy MTM Risk, Target & Lock Check
        open_legs = [rt for rt in self.legs if rt.state == "OPEN"]
        if open_legs and not self.combined_sl_hit and not self.combined_target_hit:
            if self.combined_entry_sum == 0:
                self.combined_entry_sum = sum(
                    rt.entry_price_paise * rt.spec.lots * self.spec.lot_size for rt in open_legs
                )
            unrealized = 0
            for rt in open_legs:
                b = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                px = int(b["close_paise"]) if b else rt.entry_price_paise
                unrealized += self._leg_mtm(rt, px)
            day_mtm = sum(rt.realized_gross_paise for rt in self.legs) + unrealized

            if day_mtm > self.combined_best_mtm_paise:
                self.combined_best_mtm_paise = day_mtm
            if day_mtm < self.combined_worst_mtm_paise:
                self.combined_worst_mtm_paise = day_mtm

            comb = self.spec.combined
            # Combined Profit Lock & Trail
            if comb.trail.enabled and comb.trail.lock_at_paise and comb.trail.lock_profit_paise is not None:
                if self.combined_best_mtm_paise >= comb.trail.lock_at_paise:
                    base_lock = comb.trail.lock_profit_paise
                    if comb.trail.step_value > 0 and comb.trail.move_value > 0:
                        extra = max(0, self.combined_best_mtm_paise - comb.trail.lock_at_paise)
                        step_p = int(round(comb.trail.step_value * 100.0))
                        move_p = int(round(comb.trail.move_value * 100.0))
                        if step_p > 0:
                            base_lock += (extra // step_p) * move_p
                    self.combined_locked_mtm_paise = max(self.combined_locked_mtm_paise or base_lock, base_lock)

            comb_sl_triggered = False
            comb_tgt_triggered = False
            comb_reason = "COMBINED_SL"

            if self.combined_locked_mtm_paise is not None and day_mtm <= self.combined_locked_mtm_paise:
                comb_sl_triggered = True
                comb_reason = "COMBINED_TRAIL_LOCK"
            elif comb.sl.mode == "PCT" and comb.sl.value > 0 and self.combined_entry_sum > 0:
                if day_mtm <= -int(round(self.combined_entry_sum * (comb.sl.value / 100.0))):
                    comb_sl_triggered = True
            elif comb.sl.mode == "MTM_PAISE" and comb.sl.value > 0:
                if day_mtm <= -int(round(comb.sl.value)):
                    comb_sl_triggered = True
            elif comb.target.mode == "PCT" and comb.target.value > 0 and self.combined_entry_sum > 0:
                if day_mtm >= int(round(self.combined_entry_sum * (comb.target.value / 100.0))):
                    comb_tgt_triggered = True
            elif comb.target.mode == "MTM_PAISE" and comb.target.value > 0:
                if day_mtm >= int(round(comb.target.value)):
                    comb_tgt_triggered = True

            if comb_sl_triggered or comb_tgt_triggered:
                reason_tag = "COMBINED_TARGET" if comb_tgt_triggered else comb_reason
                for rt in open_legs:
                    b = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                    px = int(b["close_paise"]) if b else rt.entry_price_paise
                    self._close_leg(rt, px, ts_utc_us, spot_paise, reason_tag, rt.expiry == day)
                    rt.state = "CLOSED_DONE"
                # Prevent unrelated waiting legs from entering later after global combined exit
                for rt in self.legs:
                    if rt.state != "CLOSED_DONE" and rt.spec.activation.mode != "ON_COMBINED_SL":
                        rt.state = "CLOSED_DONE"
                if comb_tgt_triggered:
                    self.combined_target_hit = True
                    events.append("ON_TARGET")
                else:
                    self.combined_sl_hit = True
                    events.append("ON_COMBINED_SL")

        # Mark-to-market equity point
        unrealized_now = 0
        for rt in self.legs:
            if rt.state == "OPEN":
                b = chain_for_leg(rt).get((rt.strike_paise, rt.option_type_i8))
                if b:
                    unrealized_now += self._leg_mtm(rt, int(b["close_paise"]))
        self.equity_curve.append({
            "ts_utc_us": ts_utc_us,
            "net_paise": self.cumulative_net_paise + unrealized_now,
        })
        return events

    def finalize(self) -> dict[str, Any]:
        self._finalize_current_day()
        daily_list = [self.daily_summary[k] for k in sorted(self.daily_summary.keys())]
        return {
            "metrics": compute_backtest_metrics(self.trades, self.equity_curve, daily_list),
            "trades": self.trades,
            "equity": downsample_equity(self.equity_curve),
        }


def downsample_equity(equity: list[dict[str, Any]], max_points: int = 600) -> list[dict[str, Any]]:
    n = len(equity)
    if n <= max_points:
        return equity
    step = max(1, n // max_points)
    sampled = equity[::step]
    if sampled[-1] is not equity[-1]:
        sampled.append(equity[-1])
    return sampled


def compute_backtest_metrics(
    trades: list[dict[str, Any]],
    equity: list[dict[str, Any]],
    daily_list: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    total = len(trades)
    if total == 0:
        return {
            "total_trades": 0,
            "wins": 0,
            "losses": 0,
            "win_rate_pct": 0.0,
            "gross_paise": 0,
            "total_charges_paise": 0,
            "net_paise": 0,
            "profit_factor": 0.0,
            "max_drawdown_paise": 0,
            "return_to_dd_ratio": 0.0,
            "expectancy_paise": 0,
            "avg_win_paise": 0,
            "avg_loss_paise": 0,
            "max_win_streak": 0,
            "max_loss_streak": 0,
            "sharpe_ratio": 0.0,
            "sortino_ratio": 0.0,
            "total_days": 0,
            "win_days": 0,
            "loss_days": 0,
            "day_win_rate_pct": 0.0,
            "best_day_paise": 0,
            "worst_day_paise": 0,
            "avg_day_paise": 0,
            "daily_breakdown": daily_list or [],
        }

    wins = [t for t in trades if t["net_paise"] > 0]
    losses = [t for t in trades if t["net_paise"] <= 0]
    sum_win = sum(t["net_paise"] for t in wins)
    sum_loss = abs(sum(t["net_paise"] for t in losses))
    net_paise = sum(t["net_paise"] for t in trades)
    pf = round(sum_win / sum_loss, 2) if sum_loss > 0 else (99.9 if sum_win > 0 else 0.0)

    peak = 0
    max_dd = 0
    for pt in equity:
        val = pt["net_paise"]
        if val > peak:
            peak = val
        dd = peak - val
        if dd > max_dd:
            max_dd = dd

    win_streak = 0
    loss_streak = 0
    cur_w = 0
    cur_l = 0
    for t in trades:
        if t["net_paise"] > 0:
            cur_w += 1
            cur_l = 0
            win_streak = max(win_streak, cur_w)
        else:
            cur_l += 1
            cur_w = 0
            loss_streak = max(loss_streak, cur_l)

    if daily_list is None:
        by_day: dict[str, dict[str, Any]] = {}
        for t in trades:
            d = str(t.get("entry_time_ist") or _fmt_ist(t["entry_ts_us"]))[:10]
            rec = by_day.setdefault(
                d,
                {
                    "date": d,
                    "expiry": t.get("expiry", ""),
                    "is_expiry_day": d == t.get("expiry", ""),
                    "trades": 0,
                    "gross_paise": 0,
                    "charges_paise": 0,
                    "net_paise": 0,
                    "max_profit_paise": 0,
                    "max_loss_paise": 0,
                    "exit_reasons": [],
                },
            )
            rec["trades"] += 1
            rec["gross_paise"] += t["gross_paise"]
            rec["charges_paise"] += t["charges_paise"]
            rec["net_paise"] += t["net_paise"]
            rec["max_profit_paise"] += t.get("max_profit_paise", max(0, t["gross_paise"]))
            rec["max_loss_paise"] += t.get("max_loss_paise", min(0, t["gross_paise"]))
            if t["exit_reason"] not in rec["exit_reasons"]:
                rec["exit_reasons"].append(t["exit_reason"])
        daily_list = [by_day[k] for k in sorted(by_day.keys())]

    day_nets = [d["net_paise"] for d in daily_list]
    n_days = len(day_nets)
    win_days = sum(1 for x in day_nets if x > 0)
    loss_days = sum(1 for x in day_nets if x <= 0)
    best_day = max(day_nets) if day_nets else 0
    worst_day = min(day_nets) if day_nets else 0
    avg_day = int(round(sum(day_nets) / n_days)) if n_days else 0

    sharpe = 0.0
    sortino = 0.0
    if n_days >= 2:
        arr = np.array(day_nets, dtype=np.float64)
        mean_d = float(np.mean(arr))
        std_d = float(np.std(arr, ddof=1))
        neg = arr[arr < 0]
        down_std = float(np.sqrt(np.mean(neg ** 2))) if len(neg) > 0 else 0.0
        ann_factor = math.sqrt(52.0 if all(d.get("is_expiry_day") for d in daily_list) else 252.0)
        if std_d > 1e-9:
            sharpe = round((mean_d / std_d) * ann_factor, 2)
        if down_std > 1e-9:
            sortino = round((mean_d / down_std) * ann_factor, 2)

    return {
        "total_trades": total,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate_pct": round((len(wins) / total) * 100.0, 2),
        "gross_paise": sum(t["gross_paise"] for t in trades),
        "total_charges_paise": sum(t["charges_paise"] for t in trades),
        "net_paise": net_paise,
        "profit_factor": pf,
        "max_drawdown_paise": max_dd,
        "return_to_dd_ratio": round(net_paise / max_dd, 2) if max_dd > 0 else (99.9 if net_paise > 0 else 0.0),
        "expectancy_paise": int(round(net_paise / total)),
        "avg_win_paise": int(round(sum_win / len(wins))) if wins else 0,
        "avg_loss_paise": -int(round(sum_loss / len(losses))) if losses else 0,
        "max_win_streak": win_streak,
        "max_loss_streak": loss_streak,
        "sharpe_ratio": sharpe,
        "sortino_ratio": sortino,
        "total_days": n_days,
        "win_days": win_days,
        "loss_days": loss_days,
        "day_win_rate_pct": round((win_days / n_days) * 100.0, 2) if n_days else 0.0,
        "best_day_paise": best_day,
        "worst_day_paise": worst_day,
        "avg_day_paise": avg_day,
        "daily_breakdown": daily_list,
    }


def _index_options_by_ts(options_df: pl.DataFrame) -> dict[int, list[dict[str, Any]]]:
    by_ts: dict[int, list[dict[str, Any]]] = {}
    if options_df.is_empty():
        return by_ts
    for row in options_df.iter_rows(named=True):
        by_ts.setdefault(int(row["ts_utc_us"]), []).append(row)
    return by_ts


def run_strategy_backtest(
    spec: StrategySpec,
    spot_df: pl.DataFrame,
    options_df: pl.DataFrame,
    friction: FrictionConfig | None = None,
) -> dict[str, Any]:
    """Run a single multi-leg connected strategy over canonical spot & options DataFrames."""
    vm = StrategySessionVM(spec, friction=friction, active_on_start=True)
    opt_by_ts = _index_options_by_ts(options_df)
    for row in spot_df.sort("ts_utc_us").iter_rows(named=True):
        vm.on_bar(int(row["ts_utc_us"]), int(row["close_paise"]), opt_by_ts, row)
    return vm.finalize()
