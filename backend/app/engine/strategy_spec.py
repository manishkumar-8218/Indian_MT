from typing import Literal
from pydantic import BaseModel, Field


class RiskRule(BaseModel):
    mode: Literal["NONE", "PCT", "POINTS", "SPOT_POINTS", "DELTA", "MTM_PAISE"] = "NONE"
    value: float = 0.0


class TrailRule(BaseModel):
    enabled: bool = False
    step_value: float = 0.0     # move SL every X favorable points/%
    move_value: float = 0.0     # trail by Y points/%
    mode: Literal["PCT", "POINTS"] = "PCT"
    lock_at_paise: int | None = None
    lock_profit_paise: int | None = None


class WaitAndTradeRule(BaseModel):
    enabled: bool = False
    mode: Literal["PCT", "POINTS"] = "PCT"
    direction: Literal["UP", "DOWN", "ANY"] = "UP"
    threshold: float = 0.0


class ReEntryRule(BaseModel):
    mode: Literal["NONE", "RE_ASAP", "RE_COST", "RE_MOMENTUM"] = "NONE"
    max_count: int = 0
    momentum_pct: float = 0.0


class LegActivationRule(BaseModel):
    mode: Literal[
        "ON_START",
        "ON_LEG_SL",
        "ON_LEG_TARGET",
        "ON_LEG_ENTRY",
        "ON_COMBINED_SL",
        "ON_TIME",
        "ON_SPOT_MOVE",
        "ON_MTM_LE",
        "ON_INDICATOR",
    ] = "ON_START"
    source_leg_id: str | None = None
    trigger_time: str | None = None
    threshold_value: float = 0.0
    indicator: Literal["VWAP", "EMA20", "SMA20", "ORB_HIGH", "ORB_LOW"] = "VWAP"
    indicator_condition: Literal["ABOVE", "BELOW", "CROSS_ABOVE", "CROSS_BELOW"] = "CROSS_ABOVE"


class LegActionOnExit(BaseModel):
    move_sl_to_cost_leg_ids: list[str] = Field(default_factory=list)
    square_off_leg_ids: list[str] = Field(default_factory=list)


class LegSpec(BaseModel):
    id: str
    side: Literal["BUY", "SELL"] = "SELL"
    option_type: Literal["CE", "PE"] = "CE"
    lots: int = 1
    expiry_selector: Literal["WEEKLY_0", "WEEKLY_1", "MONTHLY_0"] = "WEEKLY_0"
    strike_mode: Literal[
        "ATM_OFFSET",
        "CLOSEST_PREMIUM",
        "PREMIUM_GTE",
        "PREMIUM_LTE",
        "TARGET_DELTA",
        "TARGET_DELTA_RANGE",
        "STRADDLE_WIDTH",
        "STRADDLE_PREMIUM",
        "STRANGLE_WIDTH",
        "SPOT_PERCENT_OFFSET",
        "EXACT_STRIKE",
    ] = "ATM_OFFSET"
    strike_value: float = 0.0  # steps for ATM_OFFSET, Rs for CLOSEST_PREMIUM/GTE/LTE, |Delta| for TARGET_DELTA, mult for STRADDLE_WIDTH
    strike_value_max: float | None = None
    straddle_rounding: Literal["NEAREST", "OUTWARD"] = "NEAREST"
    wait_and_trade: WaitAndTradeRule = Field(default_factory=WaitAndTradeRule)
    sl: RiskRule = Field(default_factory=RiskRule)
    target: RiskRule = Field(default_factory=RiskRule)
    trail: TrailRule = Field(default_factory=TrailRule)
    re_entry: ReEntryRule = Field(default_factory=ReEntryRule)
    re_execute_max: int = 0
    re_execute_mode: Literal["ATM_RECALC", "SAME_STRIKE"] = "ATM_RECALC"
    move_sl_to_cost_on_other_leg_sl: bool = False
    activation: LegActivationRule = Field(default_factory=LegActivationRule)
    on_sl_action: LegActionOnExit = Field(default_factory=LegActionOnExit)
    on_target_action: LegActionOnExit = Field(default_factory=LegActionOnExit)


class CombinedRule(BaseModel):
    sl: RiskRule = Field(default_factory=RiskRule)
    target: RiskRule = Field(default_factory=RiskRule)
    trail: TrailRule = Field(default_factory=TrailRule)
    move_opposite_sl_to_cost: bool = False


class StrategySpec(BaseModel):
    id: str
    name: str
    underlying: str = "NIFTY"
    lot_size: int = 25
    strike_step: int = 50
    entry_time: str = "09:20"  # HH:MM IST
    exit_time: str = "15:15"   # HH:MM IST
    day_filter: Literal["ALL_DAYS", "EXPIRY_ONLY", "DTE_0_1", "CUSTOM_WEEKDAYS"] = "ALL_DAYS"
    active_weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])  # Mon=0..Fri=4
    legs: list[LegSpec]
    combined: CombinedRule = Field(default_factory=CombinedRule)


class DagEdge(BaseModel):
    source_id: str
    target_id: str
    trigger: Literal[
        "ON_START",
        "ON_LEG_SL",
        "ON_LEG_TARGET",
        "ON_COMBINED_SL",
        "ON_TARGET",
        "ON_MTM_LE",
        "ON_MTM_GE",
        "ON_TIME",
    ]
    threshold_paise: int = 0
    trigger_time: str | None = None
    source_leg_id: str | None = None


class StrategyDagSpec(BaseModel):
    id: str
    name: str
    strategies: list[StrategySpec]
    root_ids: list[str]
    edges: list[DagEdge] = Field(default_factory=list)
    max_daily_loss_paise: int | None = None
