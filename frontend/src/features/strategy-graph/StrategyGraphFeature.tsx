import { useEffect, useState } from "react";
import { apiFetch, type BacktestRunResponse } from "../../shared/api";
import type { FeatureProps } from "../../app/featureRegistry";

interface SavedStrategy {
  id: string;
  name: string;
  spec: Record<string, any>;
}

interface EdgeForm {
  source_id: string;
  target_id: string;
  trigger: "ON_LEG_SL" | "ON_COMBINED_SL" | "ON_TARGET" | "ON_MTM_LE" | "ON_TIME";
  threshold_rupees: number;
  trigger_time: string;
}

export function StrategyGraphFeature({ onBacktestComplete }: FeatureProps) {
  const [saved, setSaved] = useState<SavedStrategy[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rootIds, setRootIds] = useState<string[]>([]);
  const [edges, setEdges] = useState<EdgeForm[]>([]);
  const [startDate, setStartDate] = useState("2025-01-01");
  const [endDate, setEndDate] = useState("2025-02-28");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    apiFetch<{ strategies: SavedStrategy[] }>("/strategies")
      .then((r) => {
        setSaved(r.strategies);
        if (r.strategies.length > 0) {
          setSelectedIds(r.strategies.slice(0, 2).map((s) => s.id));
          setRootIds([r.strategies[0].id]);
        }
      })
      .catch(() => {});
  }, []);

  function addEdge() {
    if (selectedIds.length < 2) return;
    setEdges((prev) => [
      ...prev,
      {
        source_id: selectedIds[0],
        target_id: selectedIds[1],
        trigger: "ON_LEG_SL",
        threshold_rupees: -3000,
        trigger_time: "13:00",
      },
    ]);
  }

  async function runDag() {
    const strats = saved.filter((s) => selectedIds.includes(s.id)).map((s) => s.spec);
    if (strats.length === 0) {
      setMsg("Save at least one strategy in Strategy Builder first.");
      return;
    }
    const dag = {
      id: `dag_${Date.now()}`,
      name: "Connected Portfolio DAG",
      strategies: strats,
      root_ids: rootIds.length > 0 ? rootIds : [strats[0].id],
      edges: edges.map((e) => ({
        source_id: e.source_id,
        target_id: e.target_id,
        trigger: e.trigger,
        threshold_paise: e.threshold_rupees * 100,
        trigger_time: e.trigger === "ON_TIME" ? e.trigger_time : null,
      })),
    };
    const res = await apiFetch<BacktestRunResponse>("/backtests/run", {
      method: "POST",
      body: JSON.stringify({ start_date: startDate, end_date: endDate, dag, include_friction: true }),
    });
    setMsg(`DAG completed in ${res.duration_ms} ms (${res.metrics.total_trades} trades).`);
    onBacktestComplete(res.run_id);
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: 14 }}>
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Connected Multi-Strategy DAG</h3>
        <p style={{ margin: "0 0 12px", color: "var(--text-secondary)", fontSize: 12 }}>
          Combine multiple saved strategies as independent roots, or chain them conditionally (for example, launch Strategy B only when Strategy A hits SL).
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <h4 style={{ margin: "0 0 6px", fontSize: 12 }}>1. Include Strategies & Mark Active Roots</h4>
            {saved.map((s) => {
              const inc = selectedIds.includes(s.id);
              const isRoot = rootIds.includes(s.id);
              return (
                <div key={s.id} style={{ display: "flex", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--border-hairline)" }}>
                  <label style={{ display: "flex", gap: 6, flex: 1 }}>
                    <input
                      type="checkbox"
                      checked={inc}
                      onChange={(e) =>
                        setSelectedIds((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)))
                      }
                    />
                    <span>{s.name}</span>
                  </label>
                  {inc && (
                    <label style={{ display: "flex", gap: 4, fontSize: 11, color: "var(--accent-amber)" }}>
                      <input
                        type="checkbox"
                        checked={isRoot}
                        onChange={(e) =>
                          setRootIds((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)))
                        }
                      />
                      Start at open
                    </label>
                  )}
                </div>
              );
            })}
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
              <h4 style={{ margin: 0, fontSize: 12 }}>2. Conditional Chain Links</h4>
              <button className="btn" onClick={addEdge}>+ Add link</button>
            </div>
            {edges.map((ed, idx) => (
              <div key={idx} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center", flexWrap: "wrap" }}>
                <select className="select" value={ed.source_id} onChange={(e) => setEdges((p) => p.map((x, i) => (i === idx ? { ...x, source_id: e.target.value } : x)))}>
                  {selectedIds.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
                <select className="select" value={ed.trigger} onChange={(e) => setEdges((p) => p.map((x, i) => (i === idx ? { ...x, trigger: e.target.value as any } : x)))}>
                  <option value="ON_LEG_SL">On Leg SL</option>
                  <option value="ON_COMBINED_SL">On Combined SL</option>
                  <option value="ON_TARGET">On Target</option>
                  <option value="ON_MTM_LE">On MTM ≤ ₹</option>
                  <option value="ON_TIME">At IST Time</option>
                </select>
                <select className="select" value={ed.target_id} onChange={(e) => setEdges((p) => p.map((x, i) => (i === idx ? { ...x, target_id: e.target.value } : x)))}>
                  {selectedIds.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
                <button className="btn" onClick={() => setEdges((p) => p.filter((_, i) => i !== idx))}>×</button>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 14, alignItems: "center" }}>
          <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          <button className="btn btn-primary" onClick={runDag}>Run connected DAG</button>
          {msg && <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{msg}</span>}
        </div>
      </div>
    </div>
  );
}
