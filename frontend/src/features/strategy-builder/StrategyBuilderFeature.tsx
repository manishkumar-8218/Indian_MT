import { useState } from "react";
import { apiFetch, type BacktestRunResponse } from "../../shared/api";
import type { FeatureProps } from "../../app/featureRegistry";

interface LegForm {
  id: string;
  side: "BUY" | "SELL";
  option_type: "CE" | "PE";
  lots: number;
  expiry_selector: "WEEKLY_0" | "WEEKLY_1" | "MONTHLY_0";
  strike_mode: "ATM_OFFSET" | "CLOSEST_PREMIUM" | "TARGET_DELTA" | "STRADDLE_WIDTH" | "EXACT_STRIKE";
  strike_value: number;
  sl_mode: "NONE" | "PCT" | "POINTS";
  sl_value: number;
  target_mode: "NONE" | "PCT" | "POINTS";
  target_value: number;
  trail_enabled: boolean;
  trail_step: number;
  trail_move: number;
  wt_enabled: boolean;
  wt_dir: "UP" | "DOWN" | "ANY";
  wt_pct: number;
  re_mode: "NONE" | "RE_ASAP" | "RE_COST" | "RE_MOMENTUM";
  re_max: number;
}

export function StrategyBuilderFeature({ onBacktestComplete }: FeatureProps) {
  const [name, setName] = useState("9:20 Nifty Short Straddle");
  const [underlying, setUnderlying] = useState("NIFTY");
  const [lotSize, setLotSize] = useState(25);
  const [entryTime, setEntryTime] = useState("09:20");
  const [exitTime, setExitTime] = useState("15:15");
  const [startDate, setStartDate] = useState("2025-01-01");
  const [endDate, setEndDate] = useState("2025-03-31");
  const [combSlMode, setCombSlMode] = useState<"NONE" | "PCT" | "MTM_PAISE">("NONE");
  const [combSlVal, setCombSlVal] = useState(30);
  const [moveOppCost, setMoveOppCost] = useState(false);
  const [includeFriction, setIncludeFriction] = useState(true);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState("");

  const [legs, setLegs] = useState<LegForm[]>([
    {
      id: "leg_ce",
      side: "SELL",
      option_type: "CE",
      lots: 1,
      expiry_selector: "WEEKLY_0",
      strike_mode: "ATM_OFFSET",
      strike_value: 0,
      sl_mode: "PCT",
      sl_value: 25,
      target_mode: "NONE",
      target_value: 0,
      trail_enabled: false,
      trail_step: 10,
      trail_move: 5,
      wt_enabled: false,
      wt_dir: "UP",
      wt_pct: 5,
      re_mode: "RE_COST",
      re_max: 2,
    },
    {
      id: "leg_pe",
      side: "SELL",
      option_type: "PE",
      lots: 1,
      expiry_selector: "WEEKLY_0",
      strike_mode: "ATM_OFFSET",
      strike_value: 0,
      sl_mode: "PCT",
      sl_value: 25,
      target_mode: "NONE",
      target_value: 0,
      trail_enabled: false,
      trail_step: 10,
      trail_move: 5,
      wt_enabled: false,
      wt_dir: "UP",
      wt_pct: 5,
      re_mode: "RE_COST",
      re_max: 2,
    },
  ]);

  function addLeg() {
    setLegs((prev) => [
      ...prev,
      {
        ...prev[0],
        id: `leg_${prev.length + 1}`,
        option_type: prev.length % 2 === 0 ? "CE" : "PE",
      },
    ]);
  }

  function updateLeg(idx: number, patch: Partial<LegForm>) {
    setLegs((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function buildStrategySpec() {
    return {
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
      name,
      underlying,
      lot_size: lotSize,
      strike_step: underlying === "BANKNIFTY" || underlying === "SENSEX" ? 100 : 50,
      entry_time: entryTime,
      exit_time: exitTime,
      legs: legs.map((l) => ({
        id: l.id,
        side: l.side,
        option_type: l.option_type,
        lots: l.lots,
        expiry_selector: l.expiry_selector,
        strike_mode: l.strike_mode,
        strike_value: l.strike_value,
        wait_and_trade: { enabled: l.wt_enabled, mode: "PCT", direction: l.wt_dir, threshold: l.wt_pct },
        sl: { mode: l.sl_mode, value: l.sl_value },
        target: { mode: l.target_mode, value: l.target_value },
        trail: { enabled: l.trail_enabled, mode: "PCT", step_value: l.trail_step, move_value: l.trail_move },
        re_entry: { mode: l.re_mode, max_count: l.re_max },
      })),
      combined: {
        sl: { mode: combSlMode, value: combSlMode === "MTM_PAISE" ? combSlVal * 100 : combSlVal },
        move_opposite_sl_to_cost: moveOppCost,
      },
    };
  }

  async function saveAndRun(runNow: boolean) {
    const spec = buildStrategySpec();
    await apiFetch("/strategies", { method: "POST", body: JSON.stringify({ strategy: spec }) });
    if (!runNow) {
      setMsg("Strategy saved.");
      return;
    }
    setRunning(true);
    setMsg("Running Python backtest over Parquet Vault...");
    try {
      const res = await apiFetch<BacktestRunResponse>("/backtests/run", {
        method: "POST",
        body: JSON.stringify({
          start_date: startDate,
          end_date: endDate,
          strategy: spec,
          include_friction: includeFriction,
          slippage_points: 0.35,
        }),
      });
      setMsg(`Completed in ${res.duration_ms} ms (${res.metrics.total_trades} trades).`);
      onBacktestComplete(res.run_id);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "2fr repeat(5, 1fr)", gap: 8 }}>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Strategy name</div>
            <input className="input" style={{ width: "100%" }} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Underlying</div>
            <select className="select" style={{ width: "100%" }} value={underlying} onChange={(e) => setUnderlying(e.target.value)}>
              <option value="NIFTY">NIFTY</option>
              <option value="BANKNIFTY">BANKNIFTY</option>
              <option value="SENSEX">SENSEX</option>
            </select>
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Lot size</div>
            <input type="number" className="input mono" style={{ width: "100%" }} value={lotSize} onChange={(e) => setLotSize(Number(e.target.value))} />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Entry IST</div>
            <input className="input mono" style={{ width: "100%" }} value={entryTime} onChange={(e) => setEntryTime(e.target.value)} />
          </label>
          <label>
            <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>Square-off IST</div>
            <input className="input mono" style={{ width: "100%" }} value={exitTime} onChange={(e) => setExitTime(e.target.value)} />
          </label>
          <label style={{ display: "flex", alignItems: "flex-end", gap: 6, paddingBottom: 4 }}>
            <input type="checkbox" checked={includeFriction} onChange={(e) => setIncludeFriction(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Indian STT + Slippage</span>
          </label>
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Combined SL:</span>
            <select className="select" value={combSlMode} onChange={(e) => setCombSlMode(e.target.value as any)}>
              <option value="NONE">Off</option>
              <option value="PCT">Combined %</option>
              <option value="MTM_PAISE">Max MTM Loss (₹)</option>
            </select>
            {combSlMode !== "NONE" && (
              <input type="number" className="input mono" style={{ width: 85 }} value={combSlVal} onChange={(e) => setCombSlVal(Number(e.target.value))} />
            )}
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={moveOppCost} onChange={(e) => setMoveOppCost(e.target.checked)} />
            <span style={{ fontSize: 12 }}>Move opposite leg SL to cost on SL</span>
          </label>
        </div>
      </div>

      <div className="panel" style={{ padding: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
          <h4 style={{ margin: 0, fontSize: 13 }}>Option Legs ({legs.length})</h4>
          <button className="btn" onClick={addLeg}>+ Add leg</button>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="grid mono">
            <thead>
              <tr>
                <th>Side</th>
                <th>Opt</th>
                <th>Lots</th>
                <th>Strike Mode</th>
                <th>Value</th>
                <th>Wait & Trade</th>
                <th>SL</th>
                <th>Trail</th>
                <th>Re-Entry</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {legs.map((l, idx) => (
                <tr key={l.id}>
                  <td>
                    <select className="select" value={l.side} onChange={(e) => updateLeg(idx, { side: e.target.value as "BUY" | "SELL" })}>
                      <option value="SELL">SELL</option>
                      <option value="BUY">BUY</option>
                    </select>
                  </td>
                  <td>
                    <select className="select" value={l.option_type} onChange={(e) => updateLeg(idx, { option_type: e.target.value as "CE" | "PE" })}>
                      <option value="CE">CE</option>
                      <option value="PE">PE</option>
                    </select>
                  </td>
                  <td>
                    <input type="number" className="input" style={{ width: 52 }} value={l.lots} onChange={(e) => updateLeg(idx, { lots: Number(e.target.value) })} />
                  </td>
                  <td>
                    <select className="select" value={l.strike_mode} onChange={(e) => updateLeg(idx, { strike_mode: e.target.value as any })}>
                      <option value="ATM_OFFSET">ATM ± Step</option>
                      <option value="CLOSEST_PREMIUM">Closest ₹</option>
                      <option value="TARGET_DELTA">Target |Δ|</option>
                      <option value="STRADDLE_WIDTH">Straddle Width</option>
                      <option value="EXACT_STRIKE">Exact Strike</option>
                    </select>
                  </td>
                  <td>
                    <input type="number" step="0.05" className="input" style={{ width: 70 }} value={l.strike_value} onChange={(e) => updateLeg(idx, { strike_value: Number(e.target.value) })} />
                  </td>
                  <td>
                    <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <input type="checkbox" checked={l.wt_enabled} onChange={(e) => updateLeg(idx, { wt_enabled: e.target.checked })} />
                      {l.wt_enabled && (
                        <input type="number" className="input" style={{ width: 50 }} value={l.wt_pct} onChange={(e) => updateLeg(idx, { wt_pct: Number(e.target.value) })} />
                      )}
                    </label>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 4 }}>
                      <select className="select" value={l.sl_mode} onChange={(e) => updateLeg(idx, { sl_mode: e.target.value as any })}>
                        <option value="NONE">Off</option>
                        <option value="PCT">%</option>
                        <option value="POINTS">Pts</option>
                      </select>
                      {l.sl_mode !== "NONE" && (
                        <input type="number" className="input" style={{ width: 54 }} value={l.sl_value} onChange={(e) => updateLeg(idx, { sl_value: Number(e.target.value) })} />
                      )}
                    </div>
                  </td>
                  <td>
                    <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <input type="checkbox" checked={l.trail_enabled} onChange={(e) => updateLeg(idx, { trail_enabled: e.target.checked })} />
                      {l.trail_enabled && (
                        <span style={{ fontSize: 11 }}>{l.trail_step}/{l.trail_move}%</span>
                      )}
                    </label>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 4 }}>
                      <select className="select" value={l.re_mode} onChange={(e) => updateLeg(idx, { re_mode: e.target.value as any })}>
                        <option value="NONE">None</option>
                        <option value="RE_ASAP">RE-ASAP</option>
                        <option value="RE_COST">RE-COST</option>
                        <option value="RE_MOMENTUM">RE-MOM</option>
                      </select>
                      {l.re_mode !== "NONE" && (
                        <input type="number" className="input" style={{ width: 44 }} value={l.re_max} onChange={(e) => updateLeg(idx, { re_max: Number(e.target.value) })} />
                      )}
                    </div>
                  </td>
                  <td>
                    {legs.length > 1 && (
                      <button className="btn" onClick={() => setLegs((prev) => prev.filter((_, i) => i !== idx))}>×</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>From</span>
            <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>To</span>
            <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </label>
          <button className="btn" onClick={() => saveAndRun(false)}>Save strategy</button>
          <button className="btn btn-primary" disabled={running} onClick={() => saveAndRun(true)}>
            {running ? "Running backtest..." : "Run backtest"}
          </button>
          {msg && <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{msg}</span>}
        </div>
      </div>
    </div>
  );
}
