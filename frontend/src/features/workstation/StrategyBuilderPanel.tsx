import { useEffect, useState } from "react";
import { BookmarkPlus, GitBranch, Play, Plus, Send, SlidersHorizontal, Trash2, Copy } from "lucide-react";
import { apiFetch, backtestApi, type BacktestRunResponse } from "../../shared/api";

export type StrikeMode =
  | "ATM_OFFSET"
  | "STRADDLE_WIDTH"
  | "CLOSEST_PREMIUM"
  | "PREMIUM_GTE"
  | "PREMIUM_LTE"
  | "TARGET_DELTA"
  | "TARGET_DELTA_RANGE"
  | "STRANGLE_WIDTH"
  | "STRADDLE_PREMIUM"
  | "SPOT_PERCENT_OFFSET"
  | "EXACT_STRIKE";

export type RiskMode = "NONE" | "PCT" | "POINTS" | "SPOT_POINTS" | "DELTA" | "MTM_PAISE";
export type ReEntryMode = "NONE" | "RE_ASAP" | "RE_COST" | "RE_MOMENTUM";
export type ActivationMode =
  | "ON_START"
  | "ON_LEG_SL"
  | "ON_LEG_TARGET"
  | "ON_LEG_ENTRY"
  | "ON_COMBINED_SL"
  | "ON_TIME"
  | "ON_SPOT_MOVE"
  | "ON_MTM_LE"
  | "ON_INDICATOR";

export interface DynamicLegDraft {
  id: string;
  side: "BUY" | "SELL";
  option_type: "CE" | "PE";
  lots: number;
  expiry_selector: "WEEKLY_0" | "WEEKLY_1" | "MONTHLY_0";
  strike_mode: StrikeMode;
  strike_value: number;
  strike_value_max: number;
  straddle_rounding: "NEAREST" | "OUTWARD";
  wt_enabled: boolean;
  wt_mode: "PCT" | "POINTS";
  wt_dir: "UP" | "DOWN" | "ANY";
  wt_val: number;
  sl_mode: RiskMode;
  sl_value: number;
  target_mode: RiskMode;
  target_value: number;
  trail_step: number;
  trail_move: number;
  trail_mode: "PCT" | "POINTS";
  trail_lock_at: number;
  trail_lock_profit: number;
  re_entry: ReEntryMode;
  re_count: number;
  re_momentum_pct: number;
  re_execute_mode: "ATM_RECALC" | "SAME_STRIKE";
  re_execute_max: number;
  act_mode: ActivationMode;
  act_source_leg: string;
  act_time: string;
  act_threshold: number;
  act_indicator: "VWAP" | "EMA20" | "SMA20" | "ORB_HIGH" | "ORB_LOW";
  act_indicator_condition: "ABOVE" | "BELOW" | "CROSS_ABOVE" | "CROSS_BELOW";
  on_sl_move_cost_legs: string[];
  on_sl_sqoff_legs: string[];
  on_target_move_cost_legs: string[];
  on_target_sqoff_legs: string[];
}

export interface SecondaryStrategyDraft {
  id: string;
  name: string;
  trigger: "ON_LEG_SL" | "ON_LEG_TARGET" | "ON_COMBINED_SL" | "ON_TARGET" | "ON_MTM_LE" | "ON_MTM_GE" | "ON_TIME";
  source_leg_id: string;
  trigger_time: string;
  threshold_rs: number;
  side: "BUY" | "SELL";
  option_type: "CE" | "PE";
  strike_mode: StrikeMode;
  strike_value: number;
  sl_pct: number;
  target_pct: number;
}

interface SavedStrategyItem {
  id: string;
  name: string;
  version: number;
  updated_at: string;
  spec: Record<string, unknown>;
}

function makeDefaultLeg(idx: number, patch: Partial<DynamicLegDraft> = {}): DynamicLegDraft {
  return {
    id: `leg_${idx}`,
    side: "SELL",
    option_type: "CE",
    lots: 1,
    expiry_selector: "WEEKLY_0",
    strike_mode: "ATM_OFFSET",
    strike_value: 0,
    strike_value_max: 0.5,
    straddle_rounding: "NEAREST",
    wt_enabled: false,
    wt_mode: "PCT",
    wt_dir: "UP",
    wt_val: 5,
    sl_mode: "NONE",
    sl_value: 0,
    target_mode: "NONE",
    target_value: 0,
    trail_step: 0,
    trail_move: 0,
    trail_mode: "PCT",
    trail_lock_at: 0,
    trail_lock_profit: 0,
    re_entry: "NONE",
    re_count: 0,
    re_momentum_pct: 10,
    re_execute_mode: "ATM_RECALC",
    re_execute_max: 0,
    act_mode: "ON_START",
    act_source_leg: "leg_1",
    act_time: "11:30",
    act_threshold: 100,
    act_indicator: "VWAP",
    act_indicator_condition: "CROSS_ABOVE",
    on_sl_move_cost_legs: [],
    on_sl_sqoff_legs: [],
    on_target_move_cost_legs: [],
    on_target_sqoff_legs: [],
    ...patch,
  };
}

function nextLegId(legs: DynamicLegDraft[]) {
  let n = 1;
  while (legs.some((leg) => leg.id === `leg_${n}`)) n += 1;
  return `leg_${n}`;
}

const PRESET_EXPIRY_IRON_FLY: DynamicLegDraft[] = [
  makeDefaultLeg(1, { id: "sell_atm_ce", side: "SELL", option_type: "CE", strike_mode: "ATM_OFFSET", strike_value: 0 }),
  makeDefaultLeg(2, { id: "sell_atm_pe", side: "SELL", option_type: "PE", strike_mode: "ATM_OFFSET", strike_value: 0 }),
  makeDefaultLeg(3, { id: "buy_ce_wing", side: "BUY", option_type: "CE", strike_mode: "STRADDLE_WIDTH", strike_value: 1.0, straddle_rounding: "NEAREST" }),
  makeDefaultLeg(4, { id: "buy_pe_wing", side: "BUY", option_type: "PE", strike_mode: "STRADDLE_WIDTH", strike_value: 1.0, straddle_rounding: "NEAREST" }),
];

const PRESET_8_LEG_CONNECTED: DynamicLegDraft[] = [
  makeDefaultLeg(1, { id: "core_ce", side: "SELL", option_type: "CE", strike_mode: "ATM_OFFSET", strike_value: 0, sl_mode: "PCT", sl_value: 30, re_entry: "RE_COST", re_count: 1, on_sl_move_cost_legs: ["core_pe"] }),
  makeDefaultLeg(2, { id: "core_pe", side: "SELL", option_type: "PE", strike_mode: "ATM_OFFSET", strike_value: 0, sl_mode: "PCT", sl_value: 30, re_entry: "RE_COST", re_count: 1, on_sl_move_cost_legs: ["core_ce"] }),
  makeDefaultLeg(3, { id: "wing_ce", side: "BUY", option_type: "CE", strike_mode: "STRADDLE_WIDTH", strike_value: 1.25 }),
  makeDefaultLeg(4, { id: "wing_pe", side: "BUY", option_type: "PE", strike_mode: "STRADDLE_WIDTH", strike_value: 1.25 }),
  makeDefaultLeg(5, { id: "hedge_ce_on_sl", side: "BUY", option_type: "CE", strike_mode: "TARGET_DELTA", strike_value: 0.35, act_mode: "ON_LEG_SL", act_source_leg: "core_ce", sl_mode: "DELTA", sl_value: 0.15 }),
  makeDefaultLeg(6, { id: "hedge_pe_on_sl", side: "BUY", option_type: "PE", strike_mode: "TARGET_DELTA", strike_value: 0.35, act_mode: "ON_LEG_SL", act_source_leg: "core_pe", sl_mode: "DELTA", sl_value: 0.15 }),
  makeDefaultLeg(7, { id: "noon_otm_ce", side: "SELL", option_type: "CE", strike_mode: "CLOSEST_PREMIUM", strike_value: 35, act_mode: "ON_TIME", act_time: "12:00", sl_mode: "PCT", sl_value: 40 }),
  makeDefaultLeg(8, { id: "noon_otm_pe", side: "SELL", option_type: "PE", strike_mode: "CLOSEST_PREMIUM", strike_value: 35, act_mode: "ON_TIME", act_time: "12:00", sl_mode: "PCT", sl_value: 40 }),
];

function legSummary(l: DynamicLegDraft): string {
  const strikeTxt =
    l.strike_mode === "STRADDLE_WIDTH"
      ? `${l.strike_value}×Straddle (${l.straddle_rounding})`
      : l.strike_mode === "CLOSEST_PREMIUM"
        ? `Prem ~₹${l.strike_value}`
        : l.strike_mode === "PREMIUM_GTE"
          ? `Prem ≥₹${l.strike_value}`
          : l.strike_mode === "PREMIUM_LTE"
            ? `Prem ≤₹${l.strike_value}`
            : l.strike_mode === "TARGET_DELTA"
              ? `|Δ| ${l.strike_value}`
              : l.strike_mode === "TARGET_DELTA_RANGE"
                ? `|Δ| ${l.strike_value}–${l.strike_value_max}`
                : l.strike_mode === "STRADDLE_PREMIUM"
                  ? `Prem ${l.strike_value}×Straddle`
                  : l.strike_mode === "SPOT_PERCENT_OFFSET"
                    ? `${Math.abs(l.strike_value)}% ${l.strike_value >= 0 ? "OTM" : "ITM"}`
              : l.strike_mode === "STRANGLE_WIDTH"
                ? `${l.strike_value}% OTM`
                : l.strike_mode === "EXACT_STRIKE"
                  ? `Strike ${l.strike_value}`
                  : l.strike_value === 0
                    ? "ATM"
                    : `ATM ${l.strike_value > 0 ? "+" : ""}${l.strike_value}`;
  return `${l.lots}L · ${strikeTxt}`;
}

export function StrategyBuilderPanel({
  activeSymbol,
  onRunComplete,
  onOpenReportTab,
  onDeployLive,
}: {
  activeSymbol: string;
  onRunComplete: (res: BacktestRunResponse) => void;
  onOpenReportTab: () => void;
  onDeployLive: (payload: Record<string, unknown>) => void;
}) {
  const defaultUnderlying = ["BANKNIFTY", "SENSEX", "NIFTY"].includes(activeSymbol) ? activeSymbol : "NIFTY";
  const [underlying, setUnderlying] = useState(defaultUnderlying);
  const [strategyName, setStrategyName] = useState("NIFTY 09:30 Expiry Iron Fly (Straddle Width)");
  const [lotSize, setLotSize] = useState(defaultUnderlying === "BANKNIFTY" ? 30 : defaultUnderlying === "SENSEX" ? 20 : 75);
  const [dayFilter, setDayFilter] = useState<"EXPIRY_ONLY" | "ALL_DAYS" | "DTE_0_1" | "CUSTOM_WEEKDAYS">("EXPIRY_ONLY");
  const [activeWeekdays, setActiveWeekdays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [entryTime, setEntryTime] = useState("09:30");
  const [exitTime, setExitTime] = useState("15:15");
  const [startDate, setStartDate] = useState("2025-11-01");
  const [endDate, setEndDate] = useState("2026-07-21");
  const [includeFriction, setIncludeFriction] = useState(true);

  const [combSlMode, setCombSlMode] = useState<"NONE" | "MTM_PAISE" | "PCT">("MTM_PAISE");
  const [combSlVal, setCombSlVal] = useState(3000);
  const [combTgtMode, setCombTgtMode] = useState<"NONE" | "MTM_PAISE" | "PCT">("NONE");
  const [combTgtVal, setCombTgtVal] = useState(0);
  const [moveOppCost, setMoveOppCost] = useState(false);
  const [combinedTrail, setCombinedTrail] = useState({ enabled: false, lockAt: 0, lockProfit: 0, step: 0, move: 0 });

  const [legs, setLegs] = useState<DynamicLegDraft[]>(PRESET_EXPIRY_IRON_FLY);
  const [expandedLegId, setExpandedLegId] = useState<string | null>(null);

  const [dagEnabled, setDagEnabled] = useState(false);
  const [dagNodes, setDagNodes] = useState<SecondaryStrategyDraft[]>([]);

  const [coverageMap, setCoverageMap] = useState<Record<string, { expiries: number; rows: number; min_date: string; max_date: string }>>({});
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [savedStrategies, setSavedStrategies] = useState<SavedStrategyItem[]>([]);
  const [showSavedStrategies, setShowSavedStrategies] = useState(false);
  const [editingSavedId, setEditingSavedId] = useState<string | null>(null);
  const [renamingStrategyId, setRenamingStrategyId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  async function refreshSavedStrategies() {
    const response = await apiFetch<{ strategies: SavedStrategyItem[] }>("/strategies");
    setSavedStrategies(response.strategies || []);
  }

  function loadSavedStrategy(item: SavedStrategyItem) {
    const spec = item.spec as any;
    setEditingSavedId(item.id);
    setStrategyName(item.name);
    setUnderlying(spec.underlying || "NIFTY");
    setLotSize(Number(spec.lot_size) || 75);
    setDayFilter(spec.day_filter || "ALL_DAYS");
    setActiveWeekdays(Array.isArray(spec.active_weekdays) ? spec.active_weekdays : [0, 1, 2, 3, 4]);
    setEntryTime(spec.entry_time || "09:20");
    setExitTime(spec.exit_time || "15:15");
    setMoveOppCost(Boolean(spec.combined?.move_opposite_sl_to_cost));
    const combinedSl = spec.combined?.sl || {};
    const combinedTarget = spec.combined?.target || {};
    setCombSlMode(combinedSl.mode || "NONE");
    setCombSlVal(combinedSl.mode === "MTM_PAISE" ? (Number(combinedSl.value) || 0) / 100 : Number(combinedSl.value) || 0);
    setCombTgtMode(combinedTarget.mode || "NONE");
    setCombTgtVal(combinedTarget.mode === "MTM_PAISE" ? (Number(combinedTarget.value) || 0) / 100 : Number(combinedTarget.value) || 0);
    const combinedTrail = spec.combined?.trail || {};
    setCombinedTrail({ enabled: Boolean(combinedTrail.enabled), lockAt: (Number(combinedTrail.lock_at_paise) || 0) / 100, lockProfit: (Number(combinedTrail.lock_profit_paise) || 0) / 100, step: Number(combinedTrail.step_value) || 0, move: Number(combinedTrail.move_value) || 0 });
    setLegs((Array.isArray(spec.legs) ? spec.legs : []).map((leg: any, index: number) => {
      const riskValue = (rule: any) => rule?.mode === "MTM_PAISE" ? (Number(rule.value) || 0) / 100 : Number(rule?.value) || 0;
      const trail = leg.trail || {};
      const activation = leg.activation || {};
      return makeDefaultLeg(index + 1, {
        id: leg.id || `leg_${index + 1}`, side: leg.side || "SELL", option_type: leg.option_type || "CE", lots: Number(leg.lots) || 1,
        expiry_selector: leg.expiry_selector || "WEEKLY_0", strike_mode: leg.strike_mode || "ATM_OFFSET", strike_value: Number(leg.strike_value) || 0,
        strike_value_max: Number(leg.strike_value_max) || 0, straddle_rounding: leg.straddle_rounding || "NEAREST",
        wt_enabled: Boolean(leg.wait_and_trade?.enabled), wt_mode: leg.wait_and_trade?.mode || "PCT", wt_dir: leg.wait_and_trade?.direction || "UP", wt_val: Number(leg.wait_and_trade?.threshold) || 0,
        sl_mode: leg.sl?.mode || "NONE", sl_value: riskValue(leg.sl), target_mode: leg.target?.mode || "NONE", target_value: riskValue(leg.target),
        trail_step: Number(trail.step_value) || 0, trail_move: Number(trail.move_value) || 0, trail_mode: trail.mode || "PCT",
        trail_lock_at: (Number(trail.lock_at_paise) || 0) / 100, trail_lock_profit: (Number(trail.lock_profit_paise) || 0) / 100,
        re_entry: leg.re_entry?.mode || "NONE", re_count: Number(leg.re_entry?.max_count) || 0, re_momentum_pct: Number(leg.re_entry?.momentum_pct) || 10,
        re_execute_mode: leg.re_execute_mode || "ATM_RECALC", re_execute_max: Number(leg.re_execute_max) || 0,
        act_mode: activation.mode || "ON_START", act_source_leg: activation.source_leg_id || "", act_time: activation.trigger_time || "11:30",
        act_threshold: Number(activation.threshold_value) || 0, act_indicator: activation.indicator || "VWAP", act_indicator_condition: activation.indicator_condition || "CROSS_ABOVE",
        on_sl_move_cost_legs: leg.on_sl_action?.move_sl_to_cost_leg_ids || [], on_sl_sqoff_legs: leg.on_sl_action?.square_off_leg_ids || [],
        on_target_move_cost_legs: leg.on_target_action?.move_sl_to_cost_leg_ids || [], on_target_sqoff_legs: leg.on_target_action?.square_off_leg_ids || [],
      });
    }));
    setDagEnabled(false);
    setDagNodes([]);
    setExpandedLegId(null);
    setShowSavedStrategies(false);
    setMsg(`Loaded “${item.name}” into the builder. Save changes to update it.`);
  }

  useEffect(() => {
    backtestApi
      .optionsCoverage()
      .then((r) => setCoverageMap(r.underlyings || {}))
      .catch(() => {});
    refreshSavedStrategies().catch(() => {});
  }, []);

  const cov = coverageMap[underlying];

  function applyPreset(kind: "IRON_FLY" | "STRADDLE_RE" | "CONNECTED_8" | "DAG_RECOVERY") {
    if (kind === "IRON_FLY") {
      setStrategyName(`${underlying} 09:30 Expiry Iron Fly (Straddle Width)`);
      setDayFilter("EXPIRY_ONLY");
      setEntryTime("09:30");
      setExitTime("15:15");
      setCombSlMode("MTM_PAISE");
      setCombSlVal(3000);
      setLegs(PRESET_EXPIRY_IRON_FLY);
      setDagEnabled(false);
      setDagNodes([]);
    } else if (kind === "STRADDLE_RE") {
      setStrategyName(`${underlying} 09:20 Straddle + 25% SL + Re-Entry Cost`);
      setDayFilter("EXPIRY_ONLY");
      setEntryTime("09:20");
      setExitTime("15:15");
      setCombSlMode("MTM_PAISE");
      setCombSlVal(4000);
      setLegs([
        makeDefaultLeg(1, { id: "ce_strad", side: "SELL", option_type: "CE", sl_mode: "PCT", sl_value: 25, re_entry: "RE_COST", re_count: 2 }),
        makeDefaultLeg(2, { id: "pe_strad", side: "SELL", option_type: "PE", sl_mode: "PCT", sl_value: 25, re_entry: "RE_COST", re_count: 2 }),
      ]);
      setDagEnabled(false);
    } else if (kind === "CONNECTED_8") {
      setStrategyName(`${underlying} 8-Leg Connected Dynamic Matrix`);
      setDayFilter("EXPIRY_ONLY");
      setEntryTime("09:30");
      setExitTime("15:15");
      setCombSlMode("MTM_PAISE");
      setCombSlVal(5000);
      setLegs(PRESET_8_LEG_CONNECTED);
      setDagEnabled(false);
    } else {
      setStrategyName(`${underlying} Straddle → Backup Recovery Strategy DAG`);
      setDayFilter("EXPIRY_ONLY");
      setEntryTime("09:30");
      setExitTime("15:15");
      setCombSlMode("MTM_PAISE");
      setCombSlVal(3000);
      setLegs(PRESET_EXPIRY_IRON_FLY);
      setDagEnabled(true);
      setDagNodes([
        {
          id: "strat_recovery",
          name: "Recovery Trend Buyer (Post Combined SL)",
          trigger: "ON_COMBINED_SL",
          source_leg_id: "",
          trigger_time: "11:00",
          threshold_rs: 2000,
          side: "BUY",
          option_type: "CE",
          strike_mode: "TARGET_DELTA",
          strike_value: 0.45,
          sl_pct: 25,
          target_pct: 60,
        },
      ]);
    }
    setExpandedLegId(null);
  }

  function updateLeg(idx: number, patch: Partial<DynamicLegDraft>) {
    setLegs((curr) => curr.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function buildStrategySpecPayload(id: string, name: string) {
    const strikeStep = underlying === "NIFTY" ? 50 : 100;
    return {
      id,
      name,
      underlying,
      lot_size: Math.max(1, lotSize),
      strike_step: strikeStep,
      entry_time: entryTime,
      exit_time: exitTime,
      day_filter: dayFilter,
      active_weekdays: activeWeekdays,
      legs: legs.map((l) => ({
        id: l.id,
        side: l.side,
        option_type: l.option_type,
        lots: Math.max(1, l.lots),
        expiry_selector: l.expiry_selector,
        strike_mode: l.strike_mode,
        strike_value: Number(l.strike_value) || 0,
        strike_value_max: l.strike_mode === "TARGET_DELTA_RANGE" ? Number(l.strike_value_max) || 0 : null,
        straddle_rounding: l.straddle_rounding,
        wait_and_trade: {
          enabled: l.wt_enabled,
          mode: l.wt_mode,
          direction: l.wt_dir,
          threshold: Number(l.wt_val) || 0,
        },
        sl: {
          mode: l.sl_mode,
          value: l.sl_mode === "MTM_PAISE" ? (Number(l.sl_value) || 0) * 100 : Number(l.sl_value) || 0,
        },
        target: {
          mode: l.target_mode,
          value: l.target_mode === "MTM_PAISE" ? (Number(l.target_value) || 0) * 100 : Number(l.target_value) || 0,
        },
        trail: {
          enabled: (l.trail_step > 0 && l.trail_move > 0) || (l.trail_lock_at > 0 && l.trail_lock_profit > 0),
          step_value: l.trail_step,
          move_value: l.trail_move,
          mode: l.trail_mode,
          lock_at_paise: l.trail_lock_at > 0 ? Math.round(l.trail_lock_at * 100) : null,
          lock_profit_paise: l.trail_lock_profit > 0 ? Math.round(l.trail_lock_profit * 100) : null,
        },
        re_entry: {
          mode: l.re_entry,
          max_count: Math.max(0, l.re_count),
          momentum_pct: Math.max(1, Number(l.re_momentum_pct) || 10),
        },
        re_execute_mode: l.re_execute_mode,
        re_execute_max: Math.max(0, l.re_execute_max),
        activation: {
          mode: l.act_mode,
          source_leg_id: l.act_source_leg || null,
          trigger_time: l.act_time || null,
          threshold_value: Number(l.act_threshold) || 0,
          indicator: l.act_indicator,
          indicator_condition: l.act_indicator_condition,
        },
        on_sl_action: {
          move_sl_to_cost_leg_ids: l.on_sl_move_cost_legs,
          square_off_leg_ids: l.on_sl_sqoff_legs,
        },
        on_target_action: {
          move_sl_to_cost_leg_ids: l.on_target_move_cost_legs,
          square_off_leg_ids: l.on_target_sqoff_legs,
        },
      })),
      combined: {
        sl: {
          mode: combSlMode,
          value: combSlMode === "MTM_PAISE" ? Math.max(0, combSlVal) * 100 : Math.max(0, combSlVal),
        },
        target: {
          mode: combTgtMode,
          value: combTgtMode === "MTM_PAISE" ? Math.max(0, combTgtVal) * 100 : Math.max(0, combTgtVal),
        },
        move_opposite_sl_to_cost: moveOppCost,
        trail: {
          enabled: combinedTrail.enabled,
          step_value: combinedTrail.step,
          move_value: combinedTrail.move,
          mode: "POINTS",
          lock_at_paise: combinedTrail.enabled ? Math.round(combinedTrail.lockAt * 100) : null,
          lock_profit_paise: combinedTrail.enabled ? Math.round(combinedTrail.lockProfit * 100) : null,
        },
      },
    };
  }

  async function saveStrategy() {
    setSaving(true);
    setMsg(null);
    const safeName = strategyName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const strategyId = `strategy_${underlying.toLowerCase()}_${safeName || "untitled"}`;
    try {
      await apiFetch<{ ok: boolean; id: string }>(editingSavedId ? `/strategies/${encodeURIComponent(editingSavedId)}` : "/strategies", {
        method: editingSavedId ? "PUT" : "POST",
        body: JSON.stringify({ strategy: buildStrategySpecPayload(strategyId, strategyName.trim() || "Untitled strategy") }),
      });
      await refreshSavedStrategies();
      setMsg(dagEnabled && dagNodes.length > 0
        ? "Root strategy saved. DAG connections are included when you run a backtest."
        : editingSavedId ? "Saved strategy updated." : "Strategy saved to your library.");
    } catch (e: unknown) {
      let message = e instanceof Error ? e.message : "Could not save strategy";
      try { message = String(JSON.parse(message).detail || message); } catch { /* Keep the API message as-is. */ }
      setMsg(message);
    } finally {
      setSaving(false);
    }
  }

  async function renameSavedStrategy(strategyId: string) {
    try {
      await apiFetch(`/strategies/${encodeURIComponent(strategyId)}`, {
        method: "PATCH",
        body: JSON.stringify({ name: renameDraft }),
      });
      setRenamingStrategyId(null);
      setRenameDraft("");
      if (editingSavedId === strategyId) setStrategyName(renameDraft.trim());
      await refreshSavedStrategies();
      setMsg("Strategy name updated.");
    } catch (e: unknown) {
      let message = e instanceof Error ? e.message : "Could not rename strategy";
      try { message = String(JSON.parse(message).detail || message); } catch { /* Keep the API message as-is. */ }
      setMsg(message);
    }
  }

  async function deleteSavedStrategy(strategyId: string) {
    if (!window.confirm("Delete this saved strategy? Its existing backtest reports will remain.")) return;
    try {
      await apiFetch(`/strategies/${encodeURIComponent(strategyId)}`, { method: "DELETE" });
      if (editingSavedId === strategyId) setEditingSavedId(null);
      await refreshSavedStrategies();
      setMsg("Strategy deleted from your library.");
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Could not delete strategy");
    }
  }

  async function runBacktest() {
    setRunning(true);
    setMsg(null);
    const rootSpec = buildStrategySpecPayload("strat_root", strategyName);
    const strikeStep = underlying === "NIFTY" ? 50 : 100;

    let body: Record<string, unknown>;
    if (dagEnabled && dagNodes.length > 0) {
      const childSpecs = dagNodes.map((dn) => ({
        id: dn.id,
        name: dn.name,
        underlying,
        lot_size: Math.max(1, lotSize),
        strike_step: strikeStep,
        entry_time: entryTime,
        exit_time: exitTime,
        day_filter: dayFilter,
          active_weekdays: activeWeekdays,
        legs: [
          {
            id: `${dn.id}_leg1`,
            side: dn.side,
            option_type: dn.option_type,
            lots: 1,
            strike_mode: dn.strike_mode,
            strike_value: dn.strike_value,
            strike_value_max: dn.strike_mode === "TARGET_DELTA_RANGE" ? dn.strike_value : null,
            sl: dn.sl_pct > 0 ? { mode: "PCT", value: dn.sl_pct } : { mode: "NONE", value: 0 },
            target: dn.target_pct > 0 ? { mode: "PCT", value: dn.target_pct } : { mode: "NONE", value: 0 },
          },
        ],
      }));
      const edges = dagNodes.map((dn) => ({
        source_id: "strat_root",
        target_id: dn.id,
          trigger: dn.trigger,
          source_leg_id: dn.trigger === "ON_LEG_SL" || dn.trigger === "ON_LEG_TARGET" ? dn.source_leg_id || null : null,
        trigger_time: dn.trigger === "ON_TIME" ? dn.trigger_time : null,
          threshold_paise: dn.trigger === "ON_MTM_LE" ? -Math.abs(dn.threshold_rs * 100) : dn.trigger === "ON_MTM_GE" ? Math.abs(dn.threshold_rs * 100) : 0,
      }));
      body = {
        start_date: startDate,
        end_date: endDate,
        include_friction: includeFriction,
        dag: {
          id: "connected_strategy_dag",
          name: `${strategyName} (DAG)`,
          strategies: [rootSpec, ...childSpecs],
          root_ids: ["strat_root"],
          edges,
        },
      };
    } else {
      body = {
        start_date: startDate,
        end_date: endDate,
        include_friction: includeFriction,
        strategy: rootSpec,
      };
    }

    try {
      const res = await backtestApi.run(body);
      onRunComplete(res);
      setMsg(`Backtest #${res.run_id} finished in ${res.duration_ms}ms (${res.trades.length} legs executed). Opening full Report Tab...`);
      onOpenReportTab();
    } catch (e: unknown) {
      setMsg(e instanceof Error ? e.message : "Backtest failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {/* PRESETS */}
      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
        <span className="mono" style={{ fontSize: 10, fontWeight: 700, color: "#9A3412" }}>PRESETS:</span>
        <button className="btn" style={{ padding: "3px 8px", fontSize: 10.5, borderColor: "#F97316", background: "#FFF7ED", color: "#9A3412" }} onClick={() => applyPreset("IRON_FLY")}>
          09:30 Expiry Iron Fly (₹3k SL)
        </button>
        <button className="btn" style={{ padding: "3px 8px", fontSize: 10.5 }} onClick={() => applyPreset("STRADDLE_RE")}>
          Straddle + Re-Cost
        </button>
        <button className="btn" style={{ padding: "3px 8px", fontSize: 10.5 }} onClick={() => applyPreset("CONNECTED_8")}>
          8-Leg Connected Matrix
        </button>
        <button className="btn" style={{ padding: "3px 8px", fontSize: 10.5 }} onClick={() => applyPreset("DAG_RECOVERY")}>
          Multi-Strategy DAG
        </button>
      </div>

      {/* STRATEGY NAME + VAULT COVERAGE */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, alignItems: "center" }}>
        <input className="input" value={strategyName} onChange={(e) => setStrategyName(e.target.value)} />
        {cov && (
          <button
            className="btn mono"
            style={{ padding: "4px 8px", fontSize: 10, borderColor: "#059669", color: "#065F46", background: "#ECFDF5" }}
            onClick={() => {
              setStartDate(cov.min_date);
              setEndDate(cov.max_date);
            }}
            title={`Select all ${cov.expiries} ${underlying} option expiries (${cov.min_date} to ${cov.max_date})`}
          >
            All {cov.expiries} Expiries ({cov.min_date.slice(2)}→{cov.max_date.slice(2)})
          </button>
        )}
      </div>

      {/* UNDERLYING / DATES / TIMING / DAY FILTER */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6 }} className="mono">
        <label style={{ fontSize: 10 }}>
          Underlying
          <select
            className="select"
            style={{ width: "100%", fontSize: 11 }}
            value={underlying}
            onChange={(e) => {
              const u = e.target.value;
              setUnderlying(u);
              setLotSize(u === "BANKNIFTY" ? 30 : u === "SENSEX" ? 20 : 75);
            }}
          >
            <option value="NIFTY">NIFTY (Step 50)</option>
            <option value="BANKNIFTY">BANKNIFTY (Step 100)</option>
            <option value="SENSEX">SENSEX (Step 100)</option>
          </select>
        </label>
        <label style={{ fontSize: 10 }}>
          Lot Size
          <input type="number" className="input" style={{ width: "100%", fontSize: 11 }} value={lotSize} onChange={(e) => setLotSize(Number(e.target.value))} />
        </label>
        <label style={{ fontSize: 10 }}>
          Run On Days
          <select className="select" style={{ width: "100%", fontSize: 11 }} value={dayFilter} onChange={(e) => setDayFilter(e.target.value as typeof dayFilter)}>
            <option value="EXPIRY_ONLY">Expiry Day Only (0-DTE)</option>
            <option value="DTE_0_1">Expiry + 1 DTE</option>
            <option value="ALL_DAYS">All Trading Days</option>
            <option value="CUSTOM_WEEKDAYS">Selected weekdays</option>
          </select>
        </label>
        <label style={{ fontSize: 10 }}>
          Brokerage+Taxes
          <select className="select" style={{ width: "100%", fontSize: 11 }} value={includeFriction ? "YES" : "NO"} onChange={(e) => setIncludeFriction(e.target.value === "YES")}>
            <option value="YES">Realistic Indian Fees</option>
            <option value="NO">Zero Charges</option>
          </select>
        </label>
      </div>

      {dayFilter === "CUSTOM_WEEKDAYS" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "6px 9px", border: "1px solid #EFE3D4", borderRadius: 7, background: "#FFFBF6", fontSize: 11 }}>
          <strong>Trade on:</strong>
          {["Mon", "Tue", "Wed", "Thu", "Fri"].map((label, weekday) => (
            <label key={label} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <input type="checkbox" checked={activeWeekdays.includes(weekday)} onChange={(e) => setActiveWeekdays((days) => e.target.checked ? [...days, weekday].sort() : days.filter((day) => day !== weekday))} />
              {label}
            </label>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 0.7fr 0.7fr", gap: 6 }} className="mono">
        <label style={{ fontSize: 10 }}>From <input type="date" className="input" style={{ width: "100%", fontSize: 11 }} value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
        <label style={{ fontSize: 10 }}>To <input type="date" className="input" style={{ width: "100%", fontSize: 11 }} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
        <label style={{ fontSize: 10 }}>Entry IST <input className="input" style={{ width: "100%", fontSize: 11 }} value={entryTime} onChange={(e) => setEntryTime(e.target.value)} /></label>
        <label style={{ fontSize: 10 }}>Exit IST <input className="input" style={{ width: "100%", fontSize: 11 }} value={exitTime} onChange={(e) => setExitTime(e.target.value)} /></label>
      </div>

      {/* COMBINED STRATEGY RISK SHIELD */}
      <div style={{ padding: 9, borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA", display: "grid", gap: 6 }} className="mono">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 }}>
          <strong style={{ color: "#9A3412" }}>Combined Portfolio Risk Shield (All Legs)</strong>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, cursor: "pointer" }}>
            <input type="checkbox" checked={moveOppCost} onChange={(e) => setMoveOppCost(e.target.checked)} />
            Move Opp SL to Cost
          </label>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 0.7fr 1fr 0.7fr", gap: 6, fontSize: 10.5 }}>
          <select className="select" value={combSlMode} onChange={(e) => setCombSlMode(e.target.value as typeof combSlMode)}>
            <option value="MTM_PAISE">Combined SL (₹)</option>
            <option value="PCT">Combined SL (%)</option>
            <option value="NONE">Combined SL: Off</option>
          </select>
          <input type="number" className="input" disabled={combSlMode === "NONE"} value={combSlVal} onChange={(e) => setCombSlVal(Number(e.target.value))} />
          <select className="select" value={combTgtMode} onChange={(e) => setCombTgtMode(e.target.value as typeof combTgtMode)}>
            <option value="NONE">Combined TGT: Off</option>
            <option value="MTM_PAISE">Combined TGT (₹)</option>
            <option value="PCT">Combined TGT (%)</option>
          </select>
          <input type="number" className="input" disabled={combTgtMode === "NONE"} value={combTgtVal} onChange={(e) => setCombTgtVal(Number(e.target.value))} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto repeat(4, minmax(70px, 1fr))", gap: 6, alignItems: "center", fontSize: 10.5 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={combinedTrail.enabled} onChange={(e) => setCombinedTrail((v) => ({ ...v, enabled: e.target.checked }))} />
            Profit lock & trail
          </label>
          <input aria-label="Lock after combined profit rupees" type="number" className="input" disabled={!combinedTrail.enabled} value={combinedTrail.lockAt} onChange={(e) => setCombinedTrail((v) => ({ ...v, lockAt: Number(e.target.value) }))} placeholder="Start lock ₹" />
          <input aria-label="Minimum locked combined profit rupees" type="number" className="input" disabled={!combinedTrail.enabled} value={combinedTrail.lockProfit} onChange={(e) => setCombinedTrail((v) => ({ ...v, lockProfit: Number(e.target.value) }))} placeholder="Lock profit ₹" />
          <input aria-label="Combined trail step rupees" type="number" className="input" disabled={!combinedTrail.enabled} value={combinedTrail.step} onChange={(e) => setCombinedTrail((v) => ({ ...v, step: Number(e.target.value) }))} placeholder="Trail step ₹" />
          <input aria-label="Combined trail move rupees" type="number" className="input" disabled={!combinedTrail.enabled} value={combinedTrail.move} onChange={(e) => setCombinedTrail((v) => ({ ...v, move: Number(e.target.value) }))} placeholder="Lock more ₹" />
        </div>
      </div>

      {/* LIVE CONNECTION GRAPH */}
      {legs.some((l) => l.act_mode !== "ON_START" || l.on_sl_move_cost_legs.length > 0 || l.on_sl_sqoff_legs.length > 0 || l.on_target_move_cost_legs.length > 0 || l.on_target_sqoff_legs.length > 0) && (
        <div className="mono" style={{ padding: "6px 9px", borderRadius: 7, background: "#ECFDF5", border: "1px solid #A7F3D0", fontSize: 10.5, color: "#065F46" }}>
          <strong>Active Leg Connections:</strong>{" "}
          {legs
            .filter((l) => l.act_mode !== "ON_START")
            .map((l) => `[${l.act_mode}${l.act_source_leg ? `:${l.act_source_leg}` : ""}]→${l.id}`)
            .join(" · ")}
        </div>
      )}

      {/* MULTI-LEG BUILDER LIST (1..20 LEGS) */}
      <div style={{ display: "grid", gap: 6, maxHeight: 520, overflowY: "auto", paddingRight: 2 }}>
        {legs.map((leg, idx) => {
          const isOpen = expandedLegId === leg.id;
          return (
            <div key={leg.id} style={{ borderRadius: 8, background: "#FFFBF6", border: isOpen ? "1.5px solid #EA580C" : "1px solid #EFE3D4", padding: 8, display: "grid", gap: 6 }}>
              <div className="mono" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: 11, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ padding: "1px 5px", borderRadius: 4, background: "#EFE3D4", fontWeight: 700 }}>L{idx + 1}</span>
                  <strong style={{ color: leg.side === "SELL" ? "#DC2626" : "#059669" }}>{leg.side} {leg.option_type}</strong>
                  <span>{legSummary(leg)}</span>
                  {leg.sl_mode !== "NONE" && <span style={{ color: "#9A3412" }}>· SL {leg.sl_value}{leg.sl_mode === "PCT" ? "%" : ` ${leg.sl_mode}`}</span>}
                  {leg.re_entry !== "NONE" && <span style={{ color: "#059669" }}>· {leg.re_entry}×{leg.re_count}</span>}
                  {leg.act_mode !== "ON_START" && <span style={{ color: "#EA580C" }}>· Trigger:{leg.act_mode}</span>}
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button className="btn" style={{ padding: "2px 6px", fontSize: 10 }} onClick={() => setExpandedLegId(isOpen ? null : leg.id)}>
                    <SlidersHorizontal size={11} /> {isOpen ? "Done" : "Edit"}
                  </button>
                  <button
                    className="btn"
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    onClick={() => setLegs((c) => [...c, { ...leg, id: nextLegId(c) }])}
                    title="Duplicate leg"
                  >
                    <Copy size={11} />
                  </button>
                  {legs.length > 1 && (
                    <button className="btn" style={{ padding: "2px 6px", color: "#DC2626" }} onClick={() => setLegs((c) => c.filter((_, i) => i !== idx))}>
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              </div>

              {isOpen && (
                <div className="mono" style={{ display: "grid", gap: 6, paddingTop: 6, borderTop: "1px dashed #FDBA74", fontSize: 10.5 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "0.9fr 0.7fr 0.6fr 0.6fr 0.8fr", gap: 5 }}>
                    <input className="input" value={leg.id} onChange={(e) => updateLeg(idx, { id: e.target.value })} placeholder="Leg ID" />
                    <select className="select" value={leg.side} onChange={(e) => updateLeg(idx, { side: e.target.value as "BUY" | "SELL" })}>
                      <option value="SELL">SELL</option>
                      <option value="BUY">BUY</option>
                    </select>
                    <select className="select" value={leg.option_type} onChange={(e) => updateLeg(idx, { option_type: e.target.value as "CE" | "PE" })}>
                      <option value="CE">CE</option>
                      <option value="PE">PE</option>
                    </select>
                    <input type="number" className="input" min={1} value={leg.lots} onChange={(e) => updateLeg(idx, { lots: Number(e.target.value) })} title="Lots" />
                    <select className="select" value={leg.expiry_selector} onChange={(e) => updateLeg(idx, { expiry_selector: e.target.value as DynamicLegDraft["expiry_selector"] })}>
                      <option value="WEEKLY_0">Current Exp</option>
                      <option value="WEEKLY_1">Next Wk Exp</option>
                      <option value="MONTHLY_0">Monthly Exp</option>
                    </select>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.7fr 0.9fr", gap: 5 }}>
                    <select className="select" value={leg.strike_mode} onChange={(e) => updateLeg(idx, { strike_mode: e.target.value as StrikeMode })}>
                      <option value="ATM_OFFSET">ATM / ITM / OTM (steps)</option>
                      <option value="SPOT_PERCENT_OFFSET">ATM / ITM / OTM (% spot)</option>
                      <option value="STRADDLE_WIDTH">Strike offset from ATM straddle</option>
                      <option value="STRADDLE_PREMIUM">Premium relative to ATM straddle</option>
                      <option value="CLOSEST_PREMIUM">Closest Premium (₹)</option>
                      <option value="PREMIUM_GTE">Premium ≥ ₹</option>
                      <option value="PREMIUM_LTE">Premium ≤ ₹</option>
                      <option value="TARGET_DELTA">Target Delta |Δ|</option>
                      <option value="TARGET_DELTA_RANGE">Delta range |Δ|</option>
                      <option value="STRANGLE_WIDTH">Strangle width (% OTM)</option>
                      <option value="EXACT_STRIKE">Exact Strike</option>
                    </select>
                    <input
                      type="number"
                      step={leg.strike_mode === "ATM_OFFSET" || leg.strike_mode === "EXACT_STRIKE" ? "1" : "0.05"}
                      className="input"
                      value={leg.strike_value}
                      onChange={(e) => updateLeg(idx, { strike_value: Number(e.target.value) })}
                      title={leg.strike_mode === "STRADDLE_PREMIUM" ? "Multiplier of the current ATM CE + PE premium" : leg.strike_mode === "SPOT_PERCENT_OFFSET" ? "Positive = OTM, negative = ITM" : leg.strike_mode === "TARGET_DELTA_RANGE" ? "Lower absolute delta bound" : "Strike selection parameter"}
                    />
                    {leg.strike_mode === "TARGET_DELTA_RANGE" && <input type="number" min={0} max={1} step="0.01" className="input" value={leg.strike_value_max} onChange={(e) => updateLeg(idx, { strike_value_max: Number(e.target.value) })} title="Upper absolute delta bound" placeholder="Max |Δ|" />}
                    <select className="select" value={leg.straddle_rounding} disabled={leg.strike_mode !== "STRADDLE_WIDTH"} onChange={(e) => updateLeg(idx, { straddle_rounding: e.target.value as "NEAREST" | "OUTWARD" })}>
                      <option value="NEAREST">Round: Nearest</option>
                      <option value="OUTWARD">Round: Outward</option>
                    </select>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1.1fr 0.6fr 1.1fr 0.6fr", gap: 5 }}>
                    <select className="select" value={leg.sl_mode} onChange={(e) => updateLeg(idx, { sl_mode: e.target.value as RiskMode })}>
                      <option value="NONE">Leg SL: None</option>
                      <option value="PCT">Leg SL %</option>
                      <option value="POINTS">Leg SL Opt Pts</option>
                      <option value="SPOT_POINTS">Leg SL Spot Pts</option>
                      <option value="DELTA">Leg SL |Δ| Limit</option>
                      <option value="MTM_PAISE">Leg SL MTM ₹</option>
                    </select>
                    <input type="number" step="0.05" className="input" disabled={leg.sl_mode === "NONE"} value={leg.sl_value} onChange={(e) => updateLeg(idx, { sl_value: Number(e.target.value) })} />
                    <select className="select" value={leg.target_mode} onChange={(e) => updateLeg(idx, { target_mode: e.target.value as RiskMode })}>
                      <option value="NONE">Leg Target: None</option>
                      <option value="PCT">Leg Target %</option>
                      <option value="POINTS">Leg TGT Opt Pts</option>
                      <option value="SPOT_POINTS">Leg TGT Spot Pts</option>
                      <option value="DELTA">Leg TGT |Δ|</option>
                      <option value="MTM_PAISE">Leg TGT MTM ₹</option>
                    </select>
                    <input type="number" step="0.05" className="input" disabled={leg.target_mode === "NONE"} value={leg.target_value} onChange={(e) => updateLeg(idx, { target_value: Number(e.target.value) })} />
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 0.65fr 0.7fr 0.65fr", gap: 5, alignItems: "center" }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      <input type="checkbox" checked={leg.wt_enabled} onChange={(e) => updateLeg(idx, { wt_enabled: e.target.checked })} />
                      Wait &amp; Trade
                    </label>
                    <select className="select" disabled={!leg.wt_enabled} value={leg.wt_mode} onChange={(e) => updateLeg(idx, { wt_mode: e.target.value as DynamicLegDraft["wt_mode"] })}>
                      <option value="PCT">%</option><option value="POINTS">Points</option>
                    </select>
                    <select className="select" disabled={!leg.wt_enabled} value={leg.wt_dir} onChange={(e) => updateLeg(idx, { wt_dir: e.target.value as DynamicLegDraft["wt_dir"] })}>
                      <option value="UP">Premium up</option><option value="DOWN">Premium down</option><option value="ANY">Either way</option>
                    </select>
                    <input type="number" className="input" disabled={!leg.wt_enabled} value={leg.wt_val} onChange={(e) => updateLeg(idx, { wt_val: Number(e.target.value) })} aria-label="Wait and trade threshold" />
                  </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr repeat(5, 0.65fr)", gap: 5, alignItems: "center" }}>
                    <strong style={{ fontSize: 10.5, color: "#4B5563" }}>Trailing stop</strong>
                    <select className="select" value={leg.trail_mode} onChange={(e) => updateLeg(idx, { trail_mode: e.target.value as DynamicLegDraft["trail_mode"] })}>
                      <option value="PCT">Percent</option><option value="POINTS">Points</option>
                    </select>
                    <input type="number" min={0} className="input" value={leg.trail_step} onChange={(e) => updateLeg(idx, { trail_step: Number(e.target.value) })} placeholder="Step" aria-label="Trail step" />
                    <input type="number" min={0} className="input" value={leg.trail_move} onChange={(e) => updateLeg(idx, { trail_move: Number(e.target.value) })} placeholder="Move" aria-label="Trail move" />
                    <input type="number" min={0} className="input" value={leg.trail_lock_at} onChange={(e) => updateLeg(idx, { trail_lock_at: Number(e.target.value) })} placeholder="Lock at ₹" aria-label="Leg lock at profit rupees" />
                    <input type="number" min={0} className="input" value={leg.trail_lock_profit} onChange={(e) => updateLeg(idx, { trail_lock_profit: Number(e.target.value) })} placeholder="Lock ₹" aria-label="Leg locked profit rupees" />
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.5fr 1fr 0.7fr 0.7fr", gap: 5 }}>
                    <select className="select" value={leg.re_entry} onChange={(e) => updateLeg(idx, { re_entry: e.target.value as ReEntryMode })} title="Re-entry after this leg's stop loss">
                      <option value="NONE">On SL: No Re-Entry</option>
                      <option value="RE_ASAP">On SL: Re-Exec Immediate</option>
                      <option value="RE_COST">On SL: Re-Entry at Orig Cost</option>
                      <option value="RE_MOMENTUM">On SL: Re-Entry Momentum</option>
                    </select>
                    <input type="number" min={0} max={10} className="input" disabled={leg.re_entry === "NONE"} value={leg.re_count} onChange={(e) => updateLeg(idx, { re_count: Number(e.target.value) })} title="Max Re-Entries" />
                    <select className="select" value={leg.re_execute_mode} disabled={leg.re_entry !== "RE_ASAP"} onChange={(e) => updateLeg(idx, { re_execute_mode: e.target.value as "ATM_RECALC" | "SAME_STRIKE" })}>
                      <option value="ATM_RECALC">Recalc New Strike</option>
                      <option value="SAME_STRIKE">Same Strike Price</option>
                    </select>
                    <input type="number" min={0} className="input" value={leg.re_execute_max} onChange={(e) => updateLeg(idx, { re_execute_max: Number(e.target.value) })} title="Re-execute this leg after target exits" placeholder="Target re-exec" />
                    <input type="number" min={1} className="input" disabled={leg.re_entry !== "RE_MOMENTUM"} value={leg.re_momentum_pct} onChange={(e) => updateLeg(idx, { re_momentum_pct: Number(e.target.value) })} title="Momentum threshold percent" placeholder="Momentum %" />
                  </div>

                  {/* INTER-LEG CONNECTION WIRING */}
                  <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.9fr 0.8fr", gap: 5 }}>
                    <select className="select" value={leg.act_mode} onChange={(e) => updateLeg(idx, { act_mode: e.target.value as ActivationMode })}>
                      <option value="ON_START">Enter: At Start ({entryTime})</option>
                      <option value="ON_LEG_SL">Enter: When Leg Hits SL</option>
                      <option value="ON_LEG_TARGET">Enter: When Leg Hits Target</option>
                      <option value="ON_LEG_ENTRY">Enter: When Leg Enters</option>
                      <option value="ON_COMBINED_SL">Enter: Post Combined SL</option>
                      <option value="ON_TIME">Enter: At Specific Time</option>
                      <option value="ON_SPOT_MOVE">Enter: On Spot Move (pts)</option>
                      <option value="ON_MTM_LE">Enter: When MTM ≤ -₹</option>
                      <option value="ON_INDICATOR">Enter: On Indicator</option>
                    </select>
                    {leg.act_mode === "ON_INDICATOR" ? (
                      <select className="select" value={leg.act_indicator} onChange={(e) => updateLeg(idx, { act_indicator: e.target.value as DynamicLegDraft["act_indicator"] })}>
                        <option value="VWAP">VWAP</option><option value="EMA20">EMA 20</option><option value="SMA20">SMA 20</option><option value="ORB_HIGH">Opening range high</option><option value="ORB_LOW">Opening range low</option>
                      </select>
                    ) : leg.act_mode === "ON_TIME" ? (
                      <input className="input" value={leg.act_time} onChange={(e) => updateLeg(idx, { act_time: e.target.value })} placeholder="HH:MM" />
                    ) : leg.act_mode === "ON_SPOT_MOVE" || leg.act_mode === "ON_MTM_LE" ? (
                      <input type="number" className="input" value={leg.act_threshold} onChange={(e) => updateLeg(idx, { act_threshold: Number(e.target.value) })} placeholder="Pts / ₹" />
                    ) : (
                      <select className="select" disabled={!leg.act_mode.startsWith("ON_LEG_")} value={leg.act_source_leg} onChange={(e) => updateLeg(idx, { act_source_leg: e.target.value })}>
                        {legs.filter((x) => x.id !== leg.id).map((other) => (
                          <option key={other.id} value={other.id}>Watch: {other.id}</option>
                        ))}
                      </select>
                    )}
                    {leg.act_mode === "ON_INDICATOR" ? (
                      <select className="select" value={leg.act_indicator_condition} onChange={(e) => updateLeg(idx, { act_indicator_condition: e.target.value as DynamicLegDraft["act_indicator_condition"] })}>
                        <option value="CROSS_ABOVE">Crosses above</option><option value="CROSS_BELOW">Crosses below</option><option value="ABOVE">Price above</option><option value="BELOW">Price below</option>
                      </select>
                    ) : <span />}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                    {([
                      ["on_sl_move_cost_legs", "On this leg's SL: move other SL to entry cost"],
                      ["on_sl_sqoff_legs", "On this leg's SL: square off other legs"],
                      ["on_target_move_cost_legs", "On this leg's target: move other SL to cost"],
                      ["on_target_sqoff_legs", "On this leg's target: square off other legs"],
                    ] as const).map(([field, label]) => (
                      <label key={field} style={{ display: "grid", gap: 3, color: "#4B5563" }}>
                        {label}
                        <select
                          className="select"
                          multiple
                          size={Math.min(3, Math.max(1, legs.length - 1))}
                          value={leg[field]}
                          onChange={(e) => updateLeg(idx, { [field]: Array.from(e.currentTarget.selectedOptions, (option) => option.value) } as Partial<DynamicLegDraft>)}
                        >
                          {legs.filter((other) => other.id !== leg.id).map((other) => <option key={other.id} value={other.id}>{other.id}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* CROSS-STRATEGY DAG CHAINING */}
      <div style={{ padding: 8, borderRadius: 8, background: "#FFFFFF", border: "1px solid #EFE3D4", display: "grid", gap: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="mono" style={{ fontSize: 11, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}>
            <GitBranch size={13} color="#EA580C" /> Cross-Strategy DAG (SL / Target par New Strategy Trigger karein)
          </span>
          <button
            className="btn"
            style={{ padding: "2px 8px", fontSize: 10.5, borderColor: dagEnabled ? "#EA580C" : undefined, background: dagEnabled ? "#FFF7ED" : "#FFFFFF" }}
            onClick={() => {
              const next = !dagEnabled;
              setDagEnabled(next);
              if (next && dagNodes.length === 0) {
                setDagNodes([
                  { id: "strat_2", name: "Backup Hedge Strategy", trigger: "ON_LEG_SL", source_leg_id: legs[0]?.id || "", trigger_time: "11:00", threshold_rs: 2000, side: "BUY", option_type: "CE", strike_mode: "TARGET_DELTA", strike_value: 0.35, sl_pct: 25, target_pct: 50 },
                ]);
              }
            }}
          >
            {dagEnabled ? `DAG Active (${dagNodes.length} Linked)` : "Enable Strategy DAG"}
          </button>
        </div>

        {dagEnabled &&
          dagNodes.map((dn, idx) => (
            <div key={dn.id} className="mono" style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr 1fr 0.7fr 0.7fr auto", gap: 5, fontSize: 10.5, alignItems: "center" }}>
              <select
                className="select"
                value={dn.trigger}
                onChange={(e) => setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, trigger: e.target.value as SecondaryStrategyDraft["trigger"] } : x)))}
              >
                <option value="ON_LEG_SL">On Leg SL → Trigger</option>
                <option value="ON_LEG_TARGET">On Leg Target → Trigger</option>
                <option value="ON_COMBINED_SL">On Combined SL → Trigger</option>
                <option value="ON_TARGET">On Combined Target → Trigger</option>
                <option value="ON_TIME">At Time → Trigger</option>
                <option value="ON_MTM_LE">MTM ≤ -₹ → Trigger</option>
                <option value="ON_MTM_GE">MTM ≥ ₹ → Trigger</option>
              </select>
              {(dn.trigger === "ON_LEG_SL" || dn.trigger === "ON_LEG_TARGET") && (
                <select className="select" value={dn.source_leg_id} onChange={(e) => setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, source_leg_id: e.target.value } : x)))}>
                  <option value="">Any leg</option>
                  {legs.map((leg) => <option key={leg.id} value={leg.id}>{leg.id}</option>)}
                </select>
              )}
              {dn.trigger === "ON_TIME" && <input className="input" value={dn.trigger_time} onChange={(e) => setDagNodes((c) => c.map((x) => (x === dn ? { ...x, trigger_time: e.target.value } : x)))} aria-label="Strategy trigger time" placeholder="HH:MM" />}
              <select
                className="select"
                value={`${dn.side}_${dn.option_type}`}
                onChange={(e) => {
                  const [sd, ot] = e.target.value.split("_") as ["BUY" | "SELL", "CE" | "PE"];
                  setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, side: sd, option_type: ot } : x)));
                }}
              >
                <option value="BUY_CE">BUY CE (Delta {dn.strike_value})</option>
                <option value="BUY_PE">BUY PE (Delta {dn.strike_value})</option>
                <option value="SELL_CE">SELL CE (Delta {dn.strike_value})</option>
                <option value="SELL_PE">SELL PE (Delta {dn.strike_value})</option>
              </select>
              <input type="number" step="0.05" className="input" value={dn.strike_value} onChange={(e) => setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, strike_value: Number(e.target.value) } : x)))} title="Delta" />
              {(dn.trigger === "ON_MTM_LE" || dn.trigger === "ON_MTM_GE") && <input type="number" className="input" value={dn.threshold_rs} onChange={(e) => setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, threshold_rs: Number(e.target.value) } : x)))} title="MTM trigger in ₹" placeholder="MTM ₹" />}
              <input type="number" className="input" value={dn.sl_pct} onChange={(e) => setDagNodes((c) => c.map((x, i) => (i === idx ? { ...x, sl_pct: Number(e.target.value) } : x)))} title="SL %" />
              <button className="btn" style={{ padding: "2px 6px", color: "#DC2626" }} onClick={() => setDagNodes((c) => c.filter((_, i) => i !== idx))}><Trash2 size={11} /></button>
            </div>
          ))}
      </div>

      {msg && (
        <div className="mono" style={{ padding: "6px 9px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11, color: "#9A3412" }}>
          {msg}
        </div>
      )}

      {/* ACTIONS FOOTER */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
        <button
          className="btn"
          onClick={() => setLegs((c) => [...c, makeDefaultLeg(c.length + 1, { id: nextLegId(c) })])}
        >
          <Plus size={12} /> Add leg ({legs.length})
        </button>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn" onClick={saveStrategy} disabled={saving || running}>
            <Plus size={12} /> {saving ? "Saving strategy..." : editingSavedId ? "Update saved strategy" : dagEnabled && dagNodes.length > 0 ? "Save root strategy" : "Save strategy"}
          </button>
          <button className="btn" onClick={() => { setShowSavedStrategies(true); refreshSavedStrategies().catch(() => {}); }}>
            <BookmarkPlus size={12} /> My strategies ({savedStrategies.length})
          </button>

          <button
            className="btn"
            style={{ borderColor: "#059669", color: "#059669" }}
            onClick={() => onDeployLive(buildStrategySpecPayload("live_review_draft", strategyName))}
          >
            <Send size={12} /> Review in Live Desk
          </button>

          <button className="btn btn-primary" onClick={runBacktest} disabled={running}>
            <Play size={12} /> {running ? "Running Vault Backtest..." : "Run Backtest & Open Report Tab"}
          </button>
        </div>
      </div>
      {showSavedStrategies && (
        <div role="dialog" aria-modal="true" aria-label="My saved strategies" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowSavedStrategies(false); }} style={{ position: "fixed", zIndex: 1200, inset: 0, background: "rgba(28,25,23,.32)", display: "flex", justifyContent: "center", alignItems: "center", padding: 16 }}>
          <section className="panel" style={{ width: "min(620px, 96vw)", maxHeight: "min(75vh, 720px)", display: "flex", flexDirection: "column", padding: 14, gap: 10, background: "#FFFCF8", boxShadow: "0 20px 60px #0003" }}>
            <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div><strong style={{ fontSize: 15 }}>My strategies</strong><div style={{ fontSize: 11, color: "#78716C" }}>Rename or remove saved strategies. Duplicate names are blocked.</div></div>
              <button className="btn" onClick={() => setShowSavedStrategies(false)} aria-label="Close saved strategies">×</button>
            </header>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "grid", gap: 7 }}>
              {!savedStrategies.length && <div style={{ padding: 14, border: "1px solid #EFE3D4", borderRadius: 8, color: "#78716C", fontSize: 12 }}>No saved strategies yet.</div>}
              {savedStrategies.map((item) => <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: 9, border: "1px solid #EFE3D4", borderRadius: 8, background: "white" }}>
                {renamingStrategyId === item.id ? <>
                  <input autoFocus className="input" aria-label="New strategy name" value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
                  <button className="btn btn-primary" onClick={() => renameSavedStrategy(item.id)} disabled={!renameDraft.trim()}>Save name</button>
                  <button className="btn" onClick={() => { setRenamingStrategyId(null); setRenameDraft(""); }}>Cancel</button>
                </> : <>
                  <div style={{ flex: 1, minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12.5 }}>{item.name}</strong><span className="mono" style={{ color: "#78716C", fontSize: 10.5 }}>Version {item.version} · Updated {new Date(item.updated_at).toLocaleDateString("en-IN")}</span></div>
                  <button className="btn" onClick={() => loadSavedStrategy(item)}>{editingSavedId === item.id ? "Continue editing" : "Edit"}</button>
                  <button className="btn" onClick={() => { setRenamingStrategyId(item.id); setRenameDraft(item.name); }}>Rename</button>
                  <button className="btn" onClick={() => deleteSavedStrategy(item.id)} style={{ color: "#B91C1C" }}>Delete</button>
                </>}
              </div>)}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
