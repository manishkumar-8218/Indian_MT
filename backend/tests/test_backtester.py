from datetime import date, datetime, timedelta, timezone
import polars as pl

from app.engine.strategy_spec import (
    CombinedRule,
    DagEdge,
    LegActionOnExit,
    LegActivationRule,
    LegSpec,
    ReEntryRule,
    RiskRule,
    StrategyDagSpec,
    StrategySpec,
    TrailRule,
    WaitAndTradeRule,
)
from app.engine.backtester import run_strategy_backtest
from app.engine.dag_runner import run_dag_backtest


def _synthetic_day_data():
    # 2025-01-15 09:15 to 09:25 IST (UTC 03:45 to 03:55)
    base_utc = int(datetime(2025, 1, 15, 3, 45, tzinfo=timezone.utc).timestamp() * 1_000_000)
    spot_rows = []
    opt_rows = []
    exp = date(2025, 1, 16)
    for m in range(11):
        ts = base_utc + m * 60_000_000
        spot_px = 2400000 + m * 5000  # steady rally +50 pts per minute
        spot_rows.append({
            "symbol": "NIFTY",
            "ts_utc_us": ts,
            "open_paise": spot_px,
            "high_paise": spot_px + 1000,
            "low_paise": spot_px - 1000,
            "close_paise": spot_px,
            "volume": 0,
            "oi": 0,
        })
        for strike_rs in (23900, 24000, 24100, 24200):
            # Call increases as spot rises; Put decays then spikes at m=6 for re-entry test
            ce_base = max(2000, int((spot_px / 100 - strike_rs) * 100 + 12000))
            pe_base = max(2000, int((strike_rs - spot_px / 100) * 100 + 12000))
            if strike_rs == 24000 and m == 2:
                # 09:17 spike in 24000 CE -> triggers 25% SL on short leg
                ce_base = 22000
            if strike_rs == 24000 and m == 4:
                # 09:19 pullback back down to entry price (~14000) -> triggers RE_COST
                ce_base = 13500
            for opt_type, px in ((1, ce_base), (-1, pe_base)):
                opt_rows.append({
                    "underlying": "NIFTY",
                    "expiry": exp,
                    "strike_paise": strike_rs * 100,
                    "option_type": opt_type,
                    "ts_utc_us": ts,
                    "open_paise": px,
                    "high_paise": px + 300,
                    "low_paise": max(100, px - 300),
                    "close_paise": px,
                    "volume": 5000,
                    "oi": 200000,
                })
    return pl.DataFrame(spot_rows), pl.DataFrame(opt_rows).with_columns(pl.col("option_type").cast(pl.Int8))


def test_short_straddle_with_sl_reentry_and_combined_control():
    spot_df, opt_df = _synthetic_day_data()
    strat = StrategySpec(
        id="straddle_916",
        name="9:16 Nifty Straddle",
        underlying="NIFTY",
        lot_size=25,
        strike_step=50,
        entry_time="09:16",
        exit_time="09:24",
        legs=[
            LegSpec(
                id="leg_ce",
                side="SELL",
                option_type="CE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=0,
                sl=RiskRule(mode="PCT", value=25.0),
                re_entry=ReEntryRule(mode="RE_COST", max_count=1),
            ),
            LegSpec(
                id="leg_pe",
                side="SELL",
                option_type="PE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=0,
                sl=RiskRule(mode="PCT", value=25.0),
            ),
        ],
        combined=CombinedRule(sl=RiskRule(mode="PCT", value=40.0)),
    )
    res = run_strategy_backtest(strat, spot_df, opt_df)
    assert res["metrics"]["total_trades"] >= 3  # CE initial + PE + CE RE_COST re-entry
    assert any(t["exit_reason"] == "SL" for t in res["trades"])
    assert any(t["entry_reason"] == "RE_COST" for t in res["trades"])
    assert res["metrics"]["total_charges_paise"] > 0


def test_connected_strategy_dag_triggers_s2_on_s1_sl():
    spot_df, opt_df = _synthetic_day_data()
    s1 = StrategySpec(
        id="s1_straddle",
        name="S1 Straddle",
        underlying="NIFTY",
        lot_size=25,
        strike_step=50,
        entry_time="09:16",
        exit_time="09:24",
        legs=[
            LegSpec(
                id="s1_ce",
                side="SELL",
                option_type="CE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=0,
                sl=RiskRule(mode="PCT", value=20.0),
            )
        ],
    )
    s2 = StrategySpec(
        id="s2_trend_buy",
        name="S2 Recovery Call Buy",
        underlying="NIFTY",
        lot_size=25,
        strike_step=50,
        entry_time="09:16",
        exit_time="09:24",
        legs=[
            LegSpec(
                id="s2_ce",
                side="BUY",
                option_type="CE",
                lots=1,
                strike_mode="TARGET_DELTA",
                strike_value=0.40,
            )
        ],
    )
    dag = StrategyDagSpec(
        id="dag_chain",
        name="Straddle -> Recovery",
        strategies=[s1, s2],
        root_ids=["s1_straddle"],
        edges=[DagEdge(source_id="s1_straddle", target_id="s2_trend_buy", trigger="ON_LEG_SL")],
    )
    res = run_dag_backtest(dag, spot_df, opt_df)
    strat_ids_traded = {t["strategy_id"] for t in res["trades"]}
    assert strat_ids_traded == {"s1_straddle", "s2_trend_buy"}
    assert len(res["equity"]) > 0


def test_expiry_only_straddle_width_iron_fly_and_combined_sl():
    # Two days: Day 1 = 2025-01-15 (non-expiry), Day 2 = 2025-01-16 (expiry day, exp=2025-01-16)
    spot_rows = []
    opt_rows = []
    exp = date(2025, 1, 16)
    for d in (date(2025, 1, 15), date(2025, 1, 16)):
        base_utc = int(datetime(d.year, d.month, d.day, 3, 59, tzinfo=timezone.utc).timestamp() * 1_000_000)  # 09:29 IST
        for m in range(6):  # 09:29..09:34 IST
            ts = base_utc + m * 60_000_000
            spot_px = 2400000
            spot_rows.append({
                "symbol": "NIFTY",
                "ts_utc_us": ts,
                "open_paise": spot_px,
                "high_paise": spot_px,
                "low_paise": spot_px,
                "close_paise": spot_px,
                "volume": 0,
                "oi": 0,
            })
            for strike_rs in (23850, 23900, 23950, 24000, 24050, 24100, 24150):
                # At 09:30 (m=1): 24000 CE = ₹50, PE = ₹70 => straddle = ₹120 => wings 24100 CE & 23900 PE (nearest)
                if strike_rs == 24000:
                    ce_px = 5000 if m <= 1 else (12000 if m >= 3 else 4500)  # spikes at m=3 -> triggers combined -₹3,000 SL
                    pe_px = 7000 if m <= 1 else (8000 if m >= 3 else 6500)
                else:
                    ce_px = 1800
                    pe_px = 1800
                for opt_type, px in ((1, ce_px), (-1, pe_px)):
                    opt_rows.append({
                        "underlying": "NIFTY",
                        "expiry": exp,
                        "strike_paise": strike_rs * 100,
                        "option_type": opt_type,
                        "ts_utc_us": ts,
                        "open_paise": px,
                        "high_paise": px + 100,
                        "low_paise": max(100, px - 100),
                        "close_paise": px,
                        "volume": 1000,
                        "oi": 100000,
                        "iv_bps": 1500,
                    })

    spot_df = pl.DataFrame(spot_rows)
    opt_df = pl.DataFrame(opt_rows).with_columns(pl.col("option_type").cast(pl.Int8))
    iron_fly = StrategySpec(
        id="expiry_iron_fly",
        name="09:30 Expiry Iron Fly (Straddle Width)",
        underlying="NIFTY",
        lot_size=75,
        strike_step=50,
        entry_time="09:30",
        exit_time="15:15",
        day_filter="EXPIRY_ONLY",
        legs=[
            LegSpec(id="sell_ce", side="SELL", option_type="CE", lots=1, strike_mode="ATM_OFFSET", strike_value=0),
            LegSpec(id="sell_pe", side="SELL", option_type="PE", lots=1, strike_mode="ATM_OFFSET", strike_value=0),
            LegSpec(id="buy_ce_wing", side="BUY", option_type="CE", lots=1, strike_mode="STRADDLE_WIDTH", strike_value=1.0, straddle_rounding="NEAREST"),
            LegSpec(id="buy_pe_wing", side="BUY", option_type="PE", lots=1, strike_mode="STRADDLE_WIDTH", strike_value=1.0, straddle_rounding="NEAREST"),
        ],
        combined=CombinedRule(sl=RiskRule(mode="MTM_PAISE", value=300000)),
    )
    res = run_strategy_backtest(iron_fly, spot_df, opt_df)
    assert len(res["trades"]) == 4  # Only entered on 2025-01-16 (skipped 2025-01-15!)
    assert all(t["entry_time_ist"] == "2025-01-16 09:30" for t in res["trades"])
    strikes = {t["leg_id"]: t["strike_paise"] // 100 for t in res["trades"]}
    assert strikes["buy_ce_wing"] == 24100  # 24000 + 120 nearest = 24100
    assert strikes["buy_pe_wing"] == 23900  # 24000 - 120 nearest = 23900
    assert all(t["exit_reason"] == "COMBINED_SL" for t in res["trades"])
    assert res["metrics"]["total_days"] == 1
    assert any(t["max_profit_paise"] >= 0 and t["max_loss_paise"] < 0 for t in res["trades"])


def test_multi_leg_connected_delta_spot_sl_and_move_to_cost():
    spot_df, opt_df = _synthetic_day_data()
    # 5 legs: Leg 1 sells ATM CE with 15% SL -> triggers Leg 3 (ON_LEG_SL) + moves Leg 2 SL to cost;
    # Leg 4 buys PE with SPOT_POINTS SL; Leg 5 sells CE with DELTA SL!
    strat = StrategySpec(
        id="connected_multi",
        name="Connected Multi-Leg Matrix",
        underlying="NIFTY",
        lot_size=25,
        strike_step=50,
        entry_time="09:16",
        exit_time="09:24",
        legs=[
            LegSpec(
                id="leg_1",
                side="SELL",
                option_type="CE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=0,
                sl=RiskRule(mode="PCT", value=15.0),
                on_sl_action=LegActionOnExit(move_sl_to_cost_leg_ids=["leg_2"]),
            ),
            LegSpec(
                id="leg_2",
                side="SELL",
                option_type="PE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=0,
                sl=RiskRule(mode="PCT", value=50.0),
            ),
            LegSpec(
                id="leg_3_hedge",
                side="BUY",
                option_type="CE",
                lots=1,
                strike_mode="CLOSEST_PREMIUM",
                strike_value=80.0,
                activation=LegActivationRule(mode="ON_LEG_SL", source_leg_id="leg_1"),
            ),
            LegSpec(
                id="leg_4_spot",
                side="BUY",
                option_type="PE",
                lots=1,
                strike_mode="ATM_OFFSET",
                strike_value=-1,
                sl=RiskRule(mode="SPOT_POINTS", value=50.0),
            ),
            LegSpec(
                id="leg_5_delta",
                side="SELL",
                option_type="CE",
                lots=1,
                strike_mode="TARGET_DELTA",
                strike_value=0.45,
                sl=RiskRule(mode="DELTA", value=0.60),
            ),
        ],
    )
    res = run_strategy_backtest(strat, spot_df, opt_df)
    leg_ids = {t["leg_id"] for t in res["trades"]}
    assert {"leg_1", "leg_2", "leg_3_hedge", "leg_4_spot", "leg_5_delta"}.issubset(leg_ids)
    assert any(t["leg_id"] == "leg_4_spot" and t["exit_reason"] == "SL_SPOT" for t in res["trades"])
    assert any(t["leg_id"] == "leg_3_hedge" and "ON_LEG_SL" in t["trigger_note"] for t in res["trades"])
    assert res["metrics"]["return_to_dd_ratio"] is not None
    assert len(res["metrics"]["daily_breakdown"]) == 1
