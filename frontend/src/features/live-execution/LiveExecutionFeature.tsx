import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { execApi, type ExecutionStatus, type UnifiedExecutionMode } from "../../shared/api";

const MODE_LABELS: Record<UnifiedExecutionMode, string> = {
  PAPER: "Paper · local simulation",
  SANDBOX_1CR: "Sandbox · OpenAlgo analyzer",
  OPENALGO_LIVE: "Live · OpenAlgo broker",
  PYTHON_LIVE: "Live · Python executor",
  RUST_LIVE: "Live · Rust executor",
};

export function LiveExecutionFeature({
  onStatusChanged,
  strategyDraft,
  onClearStrategyDraft,
}: {
  onStatusChanged?: (status: ExecutionStatus) => void;
  strategyDraft?: Record<string, unknown> | null;
  onClearStrategyDraft?: () => void;
}) {
  const [state, setState] = useState<ExecutionStatus>({
    mode: "PAPER",
    max_daily_loss_paise: 500000,
    max_lots_per_order: 10,
    lot_size: 75,
    max_orders_per_minute: 10,
    kill_switch_triggered: false,
  });
  const [maxLossRs, setMaxLossRs] = useState(5000);
  const [maxLots, setMaxLots] = useState(10);
  const [maxOrders, setMaxOrders] = useState(10);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    execApi.status().then((status) => {
      setState(status);
      onStatusChanged?.(status);
      setMaxLossRs(status.max_daily_loss_paise / 100);
      setMaxLots(status.max_lots_per_order);
      setMaxOrders(status.max_orders_per_minute);
    }).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "Execution status is unavailable.");
    });
  }, []);

  async function updateMode(mode: UnifiedExecutionMode) {
    setBusy(true);
    setMessage(null);
    try {
      const next = await execApi.setMode({
        mode,
        max_daily_loss_paise: Math.max(0, Math.round(maxLossRs * 100)),
        max_lots_per_order: Math.max(1, Math.round(maxLots)),
        max_orders_per_minute: Math.max(1, Math.round(maxOrders)),
      });
      setState(next);
      onStatusChanged?.(next);
      setMessage(`Execution mode set to ${MODE_LABELS[next.mode]}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update execution mode.");
    } finally {
      setBusy(false);
    }
  }

  async function saveLimits() {
    await updateMode(state.mode);
  }

  async function triggerKill() {
    setBusy(true);
    setMessage(null);
    try {
      await execApi.killSwitch();
      const next = await execApi.status();
      setState(next);
      onStatusChanged?.(next);
      setMessage("Kill switch is active. New orders are blocked.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to activate the kill switch.");
    } finally {
      setBusy(false);
    }
  }

  const isLive = state.mode === "OPENALGO_LIVE" || state.mode === "PYTHON_LIVE" || state.mode === "RUST_LIVE";

  return (
    <section className="panel" style={{ padding: 14, display: "grid", alignContent: "start", gap: 12, minWidth: 0 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>Execution &amp; Risk</h2>
          <p style={{ margin: "4px 0 0", color: "#6B7280", fontSize: 11.5 }}>Choose a runtime and set the order limits applied by the shared risk firewall.</p>
        </div>
        {state.kill_switch_triggered ? <ShieldAlert size={20} color="#DC2626" /> : <ShieldCheck size={20} color="#059669" />}
      </header>

      <div role="status" style={{ padding: 10, borderRadius: 8, border: `1px solid ${state.kill_switch_triggered ? "#FECACA" : isLive ? "#FED7AA" : "#A7F3D0"}`, background: state.kill_switch_triggered ? "#FEF2F2" : isLive ? "#FFF7ED" : "#ECFDF5", color: state.kill_switch_triggered ? "#991B1B" : isLive ? "#9A3412" : "#065F46", fontWeight: 700 }}>
        {state.kill_switch_triggered ? "Kill switch active · order routing blocked" : MODE_LABELS[state.mode]}
      </div>

      {strategyDraft && (
        <div style={{ padding: 10, borderRadius: 8, border: "1px solid #FED7AA", background: "#FFFBF6", display: "grid", gap: 5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
            <strong style={{ fontSize: 12 }}>Backtest strategy loaded for review</strong>
            <button className="btn" style={{ padding: "3px 7px", fontSize: 10 }} onClick={onClearStrategyDraft}>Clear</button>
          </div>
          <span style={{ fontSize: 11 }}>{String(strategyDraft.name || "Untitled strategy")} · {String(strategyDraft.underlying || "NIFTY")} · {Array.isArray(strategyDraft.legs) ? strategyDraft.legs.length : 0} legs</span>
          <span style={{ fontSize: 10.5, color: "#9A3412" }}>Review the leg rules and choose a broker order separately. Loading this draft does not submit orders.</span>
        </div>
      )}

      <div style={{ display: "grid", gap: 7 }}>
        {(["PAPER", "SANDBOX_1CR", "OPENALGO_LIVE", "PYTHON_LIVE", "RUST_LIVE"] as UnifiedExecutionMode[]).map((mode) => (
          <button key={mode} className={`btn ${state.mode === mode ? mode === "PAPER" || mode === "SANDBOX_1CR" ? "btn-primary" : "btn-danger" : ""}`} disabled={busy || state.mode === mode} onClick={() => updateMode(mode)} style={{ justifyContent: "space-between", textAlign: "left" }}>
            <span>{MODE_LABELS[mode]}</span><span>{state.mode === mode ? "Active" : "Select"}</span>
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 10.5, color: "#4B5563" }}>
          Daily loss limit (₹)
          <input type="number" min={0} className="input mono" value={maxLossRs} onChange={(e) => setMaxLossRs(Number(e.target.value))} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 10.5, color: "#4B5563" }}>
          Max lots per order
          <input type="number" min={1} className="input mono" value={maxLots} onChange={(e) => setMaxLots(Number(e.target.value))} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 10.5, color: "#4B5563" }}>
          Max orders per minute
          <input type="number" min={1} className="input mono" value={maxOrders} onChange={(e) => setMaxOrders(Number(e.target.value))} />
        </label>
        <div style={{ display: "flex", alignItems: "end" }}>
          <button className="btn" disabled={busy} onClick={saveLimits} style={{ width: "100%", justifyContent: "center" }}>Save risk limits</button>
        </div>
      </div>

      <button className="btn btn-danger" disabled={busy || state.kill_switch_triggered} onClick={triggerKill} style={{ justifyContent: "center", padding: "9px 12px" }}>
        <ShieldAlert size={14} /> Activate kill switch
      </button>
      {message && <div role="status" style={{ fontSize: 11, color: state.kill_switch_triggered ? "#991B1B" : "#4B5563" }}>{message}</div>}
    </section>
  );
}
