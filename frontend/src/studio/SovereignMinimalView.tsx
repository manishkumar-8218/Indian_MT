import { useState } from "react";
import {
  BarChart3,
  Bot,
  Box,
  Database,
  GitBranch,
  Layers,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch, type BacktestRunResponse } from "../shared/api";
import { formatINR } from "../shared/format";
import { StudioChartsCanvas } from "./StudioChartsCanvas";
import { QuantSurface3D } from "./QuantSurface3D";
import type { StudioSharedProps } from "./TemplatePreviews";
import { DEMO_OPTION_CHAIN, DEMO_WATCHLIST } from "./templates";

type PanelKey = "strategy" | "backtest" | "surface3d" | "vault" | "copilot";

interface LegDraft {
  id: string;
  side: "BUY" | "SELL";
  option_type: "CE" | "PE";
  strike_mode: "ATM_OFFSET" | "CLOSEST_PREMIUM" | "TARGET_DELTA";
  strike_value: number;
  sl_pct: number;
  target_pct: number;
  trail_step: number;
  trail_move: number;
  re_entry: "NONE" | "RE_ASAP" | "RE_COST" | "RE_MOMENTUM";
  re_count: number;
}

export interface SovereignMinimalProps extends StudioSharedProps {
  onApplyLiveBacktest?: (res: BacktestRunResponse) => void;
}

export function SovereignMinimalView(p: SovereignMinimalProps) {
  const [openPanels, setOpenPanels] = useState<PanelKey[]>(["backtest"]);
  const [activeBacktestTab, setActiveBacktestTab] = useState<"OVERVIEW" | "PARAMETERS" | "CHARGES" | "LEDGER">("OVERVIEW");
  const [showAnatomyHints, setShowAnatomyHints] = useState(true);
  const [cmdText, setCmdText] = useState("");
  const [expandedPanel, setExpandedPanel] = useState<PanelKey | null>(null);
  const [runningBt, setRunningBt] = useState(false);
  const [btNotice, setBtNotice] = useState<string | null>(null);

  const [strategyName, setStrategyName] = useState("NIFTY 9:20 White × Saffron Straddle");
  const [entryTime, setEntryTime] = useState("09:20");
  const [exitTime, setExitTime] = useState("15:15");
  const [startDate, setStartDate] = useState("2025-01-02");
  const [endDate, setEndDate] = useState("2025-01-10");
  const [dagChainOn, setDagChainOn] = useState(true);
  const [legs, setLegs] = useState<LegDraft[]>([
    {
      id: "ce_leg",
      side: "SELL",
      option_type: "CE",
      strike_mode: "ATM_OFFSET",
      strike_value: 0,
      sl_pct: 25,
      target_pct: 60,
      trail_step: 10,
      trail_move: 5,
      re_entry: "RE_COST",
      re_count: 2,
    },
    {
      id: "pe_leg",
      side: "SELL",
      option_type: "PE",
      strike_mode: "ATM_OFFSET",
      strike_value: 0,
      sl_pct: 25,
      target_pct: 60,
      trail_step: 10,
      trail_move: 5,
      re_entry: "RE_ASAP",
      re_count: 1,
    },
  ]);
  const [aiPrompt, setAiPrompt] = useState("Test 0.25 Delta NIFTY Strangle with 20% SL and Trail 10/5");

  const lastBar = p.candles[p.candles.length - 1];
  const prevBar = p.candles[Math.max(0, p.candles.length - 2)];
  const pctChg = lastBar && prevBar && prevBar.close > 0 ? ((lastBar.close - prevBar.close) / prevBar.close) * 100 : 0;

  const togglePanel = (key: PanelKey) => {
    setOpenPanels((curr) => (curr.includes(key) ? curr.filter((x) => x !== key) : [...curr, key]));
    if (expandedPanel === key) setExpandedPanel(null);
  };

  async function runLiveBacktestFromPopout() {
    setRunningBt(true);
    setBtNotice(null);
    if (!openPanels.includes("backtest")) setOpenPanels((curr) => [...curr, "backtest"]);
    try {
      const res = await apiFetch<BacktestRunResponse>("/backtests/run", {
        method: "POST",
        body: JSON.stringify({
          start_date: startDate,
          end_date: endDate,
          strategy: {
            id: "studio_sovereign_custom",
            name: strategyName,
            underlying: p.symbol === "BANKNIFTY" ? "BANKNIFTY" : "NIFTY",
            lot_size: p.symbol === "BANKNIFTY" ? 30 : 75,
            strike_step: p.symbol === "BANKNIFTY" ? 100 : 50,
            entry_time: entryTime,
            exit_time: exitTime,
            legs: legs.map((l) => ({
              id: l.id,
              side: l.side,
              option_type: l.option_type,
              lots: 1,
              strike_mode: l.strike_mode,
              strike_value: l.strike_value,
              sl: l.sl_pct > 0 ? { mode: "PCT", value: l.sl_pct } : { mode: "NONE", value: 0 },
              target: l.target_pct > 0 ? { mode: "PCT", value: l.target_pct } : { mode: "NONE", value: 0 },
              trail: { enabled: l.trail_step > 0, step_value: l.trail_step, move_value: l.trail_move, mode: "PCT" },
              re_entry: { mode: l.re_entry, max_count: l.re_count },
            })),
          },
        }),
      });
      p.onApplyLiveBacktest?.(res);
      setBtNotice(`Live Vault Run (${res.duration_ms} ms) completed! Net: ${formatINR(res.metrics.net_paise)} | PF: ${res.metrics.profit_factor}`);
    } catch (e: unknown) {
      setBtNotice(e instanceof Error ? e.message : "Backtest error — ensure API (:8000) is up.");
    } finally {
      setRunningBt(false);
    }
  }

  const dockButtons: Array<{ key: PanelKey; label: string; icon: typeof SlidersHorizontal }> = [
    { key: "strategy", label: "Custom Strategy Builder", icon: SlidersHorizontal },
    { key: "backtest", label: "Backtest Data & Params", icon: BarChart3 },
    { key: "surface3d", label: "3D WebGL Surface", icon: Box },
    { key: "vault", label: "Option Chain & Brokers", icon: Database },
    { key: "copilot", label: "Antigravity AI", icon: Bot },
  ];

  const lightCard: React.CSSProperties = {
    background: "#FFFFFF",
    border: "1px solid #FDBA74",
    borderRadius: 14,
    padding: 14,
    boxShadow: "0 12px 30px rgba(234, 88, 12, 0.08)",
    color: "#111114",
  };

  return (
    <div
      style={{
        height: "100%",
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        background: "radial-gradient(ellipse 65% 40% at 50% 0%, rgba(249,115,22,0.08), transparent 70%), #FFFBF6",
        color: "#111114",
        fontFamily: "Plus Jakarta Sans, sans-serif",
      }}
    >
      {/* Top Minimalist Header */}
      <div
        style={{
          margin: "12px 16px 0",
          padding: "8px 16px",
          borderRadius: 12,
          background: "#FFFFFF",
          border: "1px solid #EFE3D4",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          boxShadow: "0 8px 24px rgba(180, 83, 9, 0.05)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <span className="mono" style={{ padding: "3px 7px", borderRadius: 6, background: "#EA580C", color: "#FFFFFF", fontSize: 11, fontWeight: 800 }}>IMT</span>
            <strong style={{ fontSize: 14, color: "#111114" }}>White × Saffron Studio</strong>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 8, padding: "4px 10px", width: 220 }}>
            <Search size={13} color="#6B7280" />
            <input
              value={cmdText}
              onChange={(e) => setCmdText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && cmdText.trim()) {
                  p.onSelectSymbol(cmdText.trim().toUpperCase());
                  setCmdText("");
                }
              }}
              placeholder="Jump: NIFTY, BANKNIFTY, RELIANCE..."
              style={{ border: "none", background: "transparent", outline: "none", color: "#111114", fontSize: 12, width: "100%" }}
            />
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            {DEMO_WATCHLIST.slice(0, 4).map((w) => (
              <button
                key={w.symbol}
                onClick={() => p.onSelectSymbol(w.symbol)}
                className="mono"
                style={{
                  padding: "3px 8px",
                  borderRadius: 6,
                  border: p.symbol === w.symbol ? "1px solid #EA580C" : "1px solid #EFE3D4",
                  background: p.symbol === w.symbol ? "#FFEDD5" : "#FFFFFF",
                  color: p.symbol === w.symbol ? "#9A3412" : "#111114",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {w.symbol}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            onClick={() => setShowAnatomyHints((v) => !v)}
            style={{
              padding: "5px 10px",
              borderRadius: 8,
              border: showAnatomyHints ? "1px solid #EA580C" : "1px solid #EFE3D4",
              background: showAnatomyHints ? "#FFF7ED" : "#FFFFFF",
              color: showAnatomyHints ? "#9A3412" : "#374151",
              fontSize: 11.5,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Sparkles size={12} /> Guide {showAnatomyHints ? "ON" : "OFF"}
          </button>
          <button
            onClick={() => setOpenPanels(["strategy", "backtest"])}
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: "none",
              background: "linear-gradient(135deg, #F97316, #EA580C)",
              color: "#FFFFFF",
              fontSize: 12,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            + Strategy & Backtest Pop-Out
          </button>
        </div>
      </div>

      {/* Main Split Canvas + Stackable Pop-Out Drawers */}
      <div style={{ flex: 1, minHeight: 0, padding: "12px 16px 76px", display: "flex", gap: 14 }}>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 14,
            background: "#FFFFFF",
            border: "1px solid #EFE3D4",
            padding: 14,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
              <span style={{ fontSize: 20, fontWeight: 800, color: "#111114" }}>{p.symbol}</span>
              <span className="mono" style={{ fontSize: 15, fontWeight: 700, color: pctChg >= 0 ? "#059669" : "#DC2626" }}>
                {lastBar ? lastBar.close.toLocaleString("en-IN") : "-"}
              </span>
              <span className="mono" style={{ fontSize: 11.5, color: "#4B5563" }}>
                {pctChg >= 0 ? "+" : ""}{pctChg.toFixed(2)}% · {p.timeframe} · VWAP + OI
              </span>
            </div>
            <div style={{ display: "flex", gap: 5 }}>
              {["1m", "5m", "15m", "1d"].map((tf) => (
                <button
                  key={tf}
                  onClick={() => p.onSelectTimeframe(tf)}
                  className="mono"
                  style={{
                    padding: "4px 9px",
                    borderRadius: 6,
                    border: "1px solid #EFE3D4",
                    background: p.timeframe === tf ? "#EA580C" : "#FFFBF6",
                    color: p.timeframe === tf ? "#FFFFFF" : "#111114",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div style={{ flex: 1, minHeight: 0 }}>
            <StudioChartsCanvas candles={p.candles} indicatorValues={p.indicatorValues} theme={p.meta.chartTheme} height={355} showOiPane={true} />
          </div>

          {showAnatomyHints && (
            <div style={{ padding: "8px 12px", borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11.5, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span>
                <strong style={{ color: "#EA580C" }}>Zero-Switch Architecture:</strong> Click any Pop-Out Dock button below to stack Strategy Builder, Backtest Params, or 3D Surface without leaving this chart.
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={() => setOpenPanels(["strategy", "backtest"])} style={{ padding: "3px 9px", borderRadius: 6, border: "1px solid #EA580C", background: "#FFFFFF", color: "#EA580C", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  Open Strategy + Backtest
                </button>
                <button onClick={() => setOpenPanels(["surface3d", "backtest"])} style={{ padding: "3px 9px", borderRadius: 6, border: "none", background: "#EA580C", color: "#FFFFFF", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  Show 3D WebGL Lab
                </button>
              </div>
            </div>
          )}
        </div>

        {openPanels.length > 0 && (
          <div style={{ width: expandedPanel ? 680 : 520, maxWidth: "56vw", display: "flex", flexDirection: "column", gap: 12, overflowY: "auto", paddingRight: 2 }}>
            {openPanels.includes("strategy") && (
              <div style={lightCard}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <SlidersHorizontal size={15} color="#EA580C" />
                    <strong style={{ fontSize: 13.5 }}>Custom Strategy & DAG Builder</strong>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button onClick={() => setExpandedPanel(expandedPanel === "strategy" ? null : "strategy")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}>
                      {expandedPanel === "strategy" ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    </button>
                    <button onClick={() => togglePanel("strategy")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}><X size={13} /></button>
                  </div>
                </div>

                <div style={{ display: "grid", gap: 8 }}>
                  <input value={strategyName} onChange={(e) => setStrategyName(e.target.value)} className="input" />
                  <div className="mono" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 70px 70px auto", gap: 6, fontSize: 11 }}>
                    <input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    <input type="date" className="input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    <input className="input" value={entryTime} onChange={(e) => setEntryTime(e.target.value)} />
                    <input className="input" value={exitTime} onChange={(e) => setExitTime(e.target.value)} />
                    <button className="btn" style={{ padding: "4px 8px", borderColor: dagChainOn ? "#EA580C" : "#EFE3D4", background: dagChainOn ? "#FFF7ED" : "#FFFFFF" }} onClick={() => setDagChainOn((v) => !v)}>
                      <GitBranch size={12} color="#EA580C" /> DAG {dagChainOn ? "ON" : "OFF"}
                    </button>
                  </div>

                  {legs.map((leg, i) => (
                    <div key={leg.id} className="mono" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: 6, alignItems: "center", padding: 8, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", fontSize: 11 }}>
                      <strong style={{ color: leg.side === "SELL" ? "#DC2626" : "#059669" }}>{leg.side} {leg.option_type}</strong>
                      <span>{leg.strike_mode} · SL {leg.sl_pct}% · TGT {leg.target_pct}%</span>
                      <input
                        type="number"
                        className="input mono"
                        style={{ width: 46, padding: "2px 4px" }}
                        value={leg.sl_pct}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setLegs((c) => c.map((x, idx) => (idx === i ? { ...x, sl_pct: v } : x)));
                        }}
                      />
                      {legs.length > 1 && (
                        <button onClick={() => setLegs((c) => c.filter((_, idx) => idx !== i))} style={{ border: "none", background: "transparent", color: "#DC2626", cursor: "pointer" }}><Trash2 size={13} /></button>
                      )}
                    </div>
                  ))}

                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <button className="btn" onClick={() => setLegs((c) => [...c, { id: `leg_${c.length + 1}`, side: "BUY", option_type: "PE", strike_mode: "TARGET_DELTA", strike_value: 0.2, sl_pct: 30, target_pct: 80, trail_step: 0, trail_move: 0, re_entry: "NONE", re_count: 0 }])}>
                      <Plus size={12} /> Add Leg
                    </button>
                    <button className="btn btn-primary" onClick={runLiveBacktestFromPopout} disabled={runningBt}>
                      <Play size={12} /> {runningBt ? "Running..." : "Backtest on 6.18 GB Vault"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {openPanels.includes("backtest") && (
              <div style={lightCard}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <BarChart3 size={15} color="#EA580C" />
                    <strong style={{ fontSize: 13.5 }}>Backtest Data & All Parameters ({p.backtestSummary.run_id})</strong>
                  </div>
                  <button onClick={() => togglePanel("backtest")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}><X size={13} /></button>
                </div>

                {btNotice && <div className="mono" style={{ padding: "6px 10px", marginBottom: 8, borderRadius: 7, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11, color: "#9A3412" }}>{btNotice}</div>}

                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid #EFE3D4", paddingBottom: 8, marginBottom: 10 }}>
                  {(["OVERVIEW", "PARAMETERS", "CHARGES", "LEDGER"] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setActiveBacktestTab(t)}
                      style={{
                        padding: "4px 9px",
                        borderRadius: 6,
                        border: "1px solid #EFE3D4",
                        background: activeBacktestTab === t ? "#EA580C" : "#FFFBF6",
                        color: activeBacktestTab === t ? "#FFFFFF" : "#111114",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {t === "OVERVIEW" ? "KPIs & Equity" : t === "PARAMETERS" ? "Strategy Params" : t === "CHARGES" ? "Taxes & Slippage" : `Tradebook (${p.trades.length})`}
                    </button>
                  ))}
                </div>

                {activeBacktestTab === "OVERVIEW" && (
                  <div style={{ display: "grid", gap: 8 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                      <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                        <div style={{ fontSize: 10.5, color: "#6B7280" }}>Net Profit</div>
                        <div className="mono" style={{ fontSize: 15, fontWeight: 800, color: "#059669" }}>{p.backtestSummary.net_inr}</div>
                      </div>
                      <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                        <div style={{ fontSize: 10.5, color: "#6B7280" }}>PF · Win %</div>
                        <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>{p.backtestSummary.profit_factor} · {p.backtestSummary.win_rate_pct}%</div>
                      </div>
                      <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                        <div style={{ fontSize: 10.5, color: "#6B7280" }}>Max Drawdown</div>
                        <div className="mono" style={{ fontSize: 14, fontWeight: 700, color: "#DC2626" }}>-{p.backtestSummary.max_dd_inr}</div>
                      </div>
                    </div>
                  </div>
                )}

                {activeBacktestTab === "PARAMETERS" && (
                  <div className="mono" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 11 }}>
                    <div style={{ padding: 8, borderRadius: 6, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                      <div>Window: {entryTime}–{exitTime} · {p.symbol}</div>
                      <div>Legs: {legs.length} · Trail: {legs[0]?.trail_step}/{legs[0]?.trail_move}%</div>
                    </div>
                    <div style={{ padding: 8, borderRadius: 6, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                      <div>Trades: {p.backtestSummary.total_trades} · PF: {p.backtestSummary.profit_factor}</div>
                      <div>Re-Entry: {legs[0]?.re_entry} x{legs[0]?.re_count}</div>
                    </div>
                  </div>
                )}

                {activeBacktestTab === "CHARGES" && (
                  <div className="mono" style={{ padding: 10, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", fontSize: 11 }}>
                    <div>Total Statutory Fees: <strong style={{ color: "#DC2626" }}>{p.backtestSummary.charges_inr}</strong></div>
                    <div style={{ color: "#4B5563", marginTop: 4 }}>Brokerage Rs 20/order + STT + NSE Txn + SEBI + GST 18% + Stamp Duty</div>
                  </div>
                )}

                {activeBacktestTab === "LEDGER" && (
                  <div style={{ maxHeight: 190, overflowY: "auto" }}>
                    <table className="grid mono" style={{ fontSize: 11 }}>
                      <thead>
                        <tr><th>Leg</th><th>Strike</th><th>Entry→Exit</th><th>Reason</th><th style={{ textAlign: "right" }}>Net ₹</th></tr>
                      </thead>
                      <tbody>
                        {p.trades.map((tr, idx) => (
                          <tr key={idx}>
                            <td>{tr.side} {tr.option_type}</td>
                            <td>{tr.strike}</td>
                            <td>{tr.entry.toFixed(1)}→{tr.exit.toFixed(1)}</td>
                            <td style={{ color: "#EA580C" }}>{tr.reason}</td>
                            <td style={{ textAlign: "right", color: tr.net >= 0 ? "#059669" : "#DC2626", fontWeight: 700 }}>{tr.net >= 0 ? "+" : ""}₹{tr.net.toFixed(0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {openPanels.includes("surface3d") && (
              <div style={{ ...lightCard, height: 350, display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Box size={15} color="#EA580C" />
                    <strong style={{ fontSize: 13.5 }}>3D Quantitative Surface (Three.js)</strong>
                  </div>
                  <button onClick={() => togglePanel("surface3d")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}><X size={13} /></button>
                </div>
                <QuantSurface3D spot={lastBar?.close ?? 25144} slPct={legs[0]?.sl_pct ?? 25} />
              </div>
            )}

            {openPanels.includes("vault") && (
              <div style={lightCard}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Layers size={15} color="#EA580C" />
                    <strong style={{ fontSize: 13.5 }}>Option Chain & Vault ({p.vaultGb} GB)</strong>
                  </div>
                  <button onClick={() => togglePanel("vault")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}><X size={13} /></button>
                </div>
                <table className="grid mono" style={{ fontSize: 11 }}>
                  <thead><tr><th>CE OI</th><th>CE LTP</th><th style={{ textAlign: "center" }}>STRIKE</th><th>PE LTP</th><th>PE OI</th></tr></thead>
                  <tbody>
                    {DEMO_OPTION_CHAIN.map((r) => (
                      <tr key={r.strike}>
                        <td style={{ color: "#059669" }}>{r.ceOiLakh}L</td>
                        <td>{r.ceLtp}</td>
                        <td style={{ textAlign: "center", fontWeight: 700, background: r.strike === 25150 ? "#FED7AA" : "transparent" }}>{r.strike}</td>
                        <td>{r.peLtp}</td>
                        <td style={{ color: "#DC2626" }}>{r.peOiLakh}L</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {openPanels.includes("copilot") && (
              <div style={lightCard}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Bot size={15} color="#EA580C" />
                    <strong style={{ fontSize: 13.5 }}>Antigravity MCP Copilot</strong>
                  </div>
                  <button onClick={() => togglePanel("copilot")} style={{ border: "1px solid #EFE3D4", background: "#FFFBF6", borderRadius: 6, padding: 4, cursor: "pointer" }}><X size={13} /></button>
                </div>
                <textarea value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} rows={2} className="input" style={{ width: "100%" }} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating White & Orange Pop-Out Dock */}
      <div style={{ position: "absolute", bottom: 14, left: "50%", transform: "translateX(-50%)", padding: "6px 10px", borderRadius: 14, background: "#FFFFFF", border: "1px solid #FDBA74", boxShadow: "0 10px 28px rgba(234, 88, 12, 0.14)", display: "flex", alignItems: "center", gap: 6, zIndex: 25 }}>
        <span className="mono" style={{ fontSize: 10.5, color: "#EA580C", fontWeight: 700, padding: "0 4px" }}>POP-OUT DOCK:</span>
        {dockButtons.map((b) => {
          const active = openPanels.includes(b.key);
          const Icon = b.icon;
          return (
            <button
              key={b.key}
              onClick={() => togglePanel(b.key)}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                background: active ? "#EA580C" : "#FFFBF6",
                color: active ? "#FFFFFF" : "#111114",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap",
              }}
            >
              <Icon size={13} />
              {b.label}
              {active ? " ✓" : " +"}
            </button>
          );
        })}
      </div>
    </div>
  );
}
