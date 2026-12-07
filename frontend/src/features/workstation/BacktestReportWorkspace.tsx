import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  Download,
  ExternalLink,
  Layers,
  LineChart,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import {
  backtestApi,
  optionMarketApi,
  type BacktestRunResponse,
  type BacktestTradeRow,
  type OptionContractTarget,
} from "../../shared/api";
import { formatINR } from "../../shared/format";
import { StudioChartsCanvas } from "../../studio/StudioChartsCanvas";
import type { CandleBar } from "../../studio/templates";
import { OptionChainPopout } from "./OpenAlgoPopouts";

const REPORT_CHART_THEME = {
  name: "White & Orange",
  bg: "#FFFFFF",
  grid: "#F4EDE4",
  text: "#111114",
  border: "#EFE3D4",
  up: "#059669",
  down: "#DC2626",
  accent: "#EA580C",
  oi: "#D97706",
  vol: "#F97316",
};

type ReportTab = "EQUITY" | "DAYS" | "TRADES" | "SPEC";

function formatShortINR(paise: number | undefined): string {
  const val = (paise ?? 0) / 100;
  const sign = val < 0 ? "-" : "";
  return `${sign}₹${Math.abs(val).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BacktestReportWorkspace({
  runData,
  onSelectRunId,
  onBackToBuilder,
  onOpenOptionChart,
  onOpenHistoricalChain,
  standalone = false,
}: {
  runData: BacktestRunResponse | null;
  onSelectRunId: (id: string) => void;
  onBackToBuilder?: () => void;
  onOpenOptionChart?: (contract: OptionContractTarget) => void;
  onOpenHistoricalChain?: (focus: { underlying: string; expiry: string; atIst: string; highlightStrike?: number }) => void;
  standalone?: boolean;
}) {
  const [tab, setTab] = useState<ReportTab>("EQUITY");
  const [runsList, setRunsList] = useState<Array<{ id: string; dag_id: string | null; duration_ms: number; created_at: string; net_paise: number }>>([]);
  const [tradeFilter, setTradeFilter] = useState("");
  const [reasonFilter, setReasonFilter] = useState("ALL");
  const [inspector, setInspector] = useState<
    | { kind: "CHART"; contract: OptionContractTarget; trade?: BacktestTradeRow }
    | { kind: "CHAIN"; underlying: string; expiry: string; atIst: string; highlightStrike?: number }
    | null
  >(null);
  const [inspTf, setInspTf] = useState<"1m" | "5m" | "15m">("5m");
  const [inspCandles, setInspCandles] = useState<CandleBar[]>([]);
  const [inspLoading, setInspLoading] = useState(false);

  const reportUnderlying = String(
    (runData?.snapshot as { underlying?: string; strategies?: Array<{ underlying?: string }> } | undefined)?.underlying ||
      (runData?.snapshot as { strategies?: Array<{ underlying?: string }> } | undefined)?.strategies?.[0]?.underlying ||
      "NIFTY"
  ).toUpperCase();

  useEffect(() => {
    if (inspector?.kind !== "CHART") return;
    let cancelled = false;
    setInspLoading(true);
    optionMarketApi
      .optionCandles({
        underlying: inspector.contract.underlying,
        expiry: inspector.contract.expiry,
        strike: inspector.contract.strike,
        option_type: inspector.contract.option_type,
        timeframe: inspTf,
        limit: 4000,
      })
      .then((res) => {
        if (!cancelled) setInspCandles(res.candles || []);
      })
      .catch(() => {
        if (!cancelled) setInspCandles([]);
      })
      .finally(() => {
        if (!cancelled) setInspLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspector, inspTf]);

  useEffect(() => {
    backtestApi
      .listRuns()
      .then((r) => {
        setRunsList(
          r.runs.map((x) => ({
            id: x.id,
            dag_id: x.dag_id,
            duration_ms: x.duration_ms,
            created_at: x.created_at,
            net_paise: x.metrics?.net_paise ?? 0,
          }))
        );
      })
      .catch(() => {});
  }, [runData?.run_id, runData?.id]);

  const activeId = runData?.run_id || runData?.id || "";
  const metrics = runData?.metrics;
  const trades = runData?.trades || [];
  const dailyRows = metrics?.daily_breakdown || [];
  const equity = runData?.equity || [];

  const exitCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of trades) {
      map[t.exit_reason] = (map[t.exit_reason] || 0) + 1;
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [trades]);

  const filteredTrades = useMemo(() => {
    const q = tradeFilter.trim().toLowerCase();
    return trades.filter((t) => {
      if (reasonFilter !== "ALL" && t.exit_reason !== reasonFilter) return false;
      if (!q) return true;
      return (
        t.leg_id.toLowerCase().includes(q) ||
        t.strategy_id.toLowerCase().includes(q) ||
        String(Math.round(t.strike_paise / 100)).includes(q) ||
        (t.entry_time_ist || "").toLowerCase().includes(q) ||
        (t.trigger_note || "").toLowerCase().includes(q) ||
        t.exit_reason.toLowerCase().includes(q)
      );
    });
  }, [trades, tradeFilter, reasonFilter]);

  const chartSvg = useMemo(() => {
    if (!equity.length) {
      return { eqPath: "M10,70 L750,70", ddPath: "M10,120 L750,120", minV: 0, maxV: 0, minDd: 0, zeroY: 70 };
    }
    const vals = equity.map((p) => p.net_paise / 100);
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(0, ...vals);
    const span = Math.max(1, maxV - minV);
    const W = 760;
    const eqTop = 10;
    const eqBot = 128;
    const toX = (i: number) => (vals.length <= 1 ? W / 2 : 12 + (i / (vals.length - 1)) * (W - 24));
    const toY = (v: number) => eqBot - ((v - minV) / span) * (eqBot - eqTop);
    const eqPath = vals.map((v, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
    const zeroY = toY(0);

    let peak = 0;
    const dds = vals.map((v) => {
      if (v > peak) peak = v;
      return v - peak; // <= 0
    });
    const minDd = Math.min(0, ...dds);
    const ddSpan = Math.max(1, Math.abs(minDd));
    const ddTop = 144;
    const ddBot = 196;
    const ddPath = dds
      .map((d, i) => {
        const y = ddTop + (Math.abs(d) / ddSpan) * (ddBot - ddTop);
        return `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    return { eqPath, ddPath, minV, maxV, minDd, zeroY };
  }, [equity]);

  function exportCsv() {
    if (!trades.length) return;
    const headers = [
      "strategy_id",
      "leg_id",
      "side",
      "option_type",
      "strike",
      "expiry",
      "qty",
      "entry_time_ist",
      "exit_time_ist",
      "entry_spot",
      "exit_spot",
      "entry_price",
      "exit_price",
      "highest_profit_mfe_rs",
      "mfe_time_ist",
      "deepest_loss_mae_rs",
      "mae_time_ist",
      "gross_rs",
      "charges_rs",
      "net_rs",
      "entry_reason",
      "exit_reason",
      "trigger_note",
    ];
    const rows = trades.map((t: BacktestTradeRow) => [
      t.strategy_id,
      t.leg_id,
      t.side,
      t.option_type,
      (t.strike_paise / 100).toFixed(0),
      t.expiry,
      t.qty,
      t.entry_time_ist || "",
      t.exit_time_ist || "",
      ((t.entry_spot_paise ?? 0) / 100).toFixed(2),
      ((t.exit_spot_paise ?? 0) / 100).toFixed(2),
      (t.entry_paise / 100).toFixed(2),
      (t.exit_paise / 100).toFixed(2),
      ((t.max_profit_paise ?? 0) / 100).toFixed(2),
      t.max_profit_time_ist || "",
      ((t.max_loss_paise ?? 0) / 100).toFixed(2),
      t.max_loss_time_ist || "",
      (t.gross_paise / 100).toFixed(2),
      (t.charges_paise / 100).toFixed(2),
      (t.net_paise / 100).toFixed(2),
      t.entry_reason,
      t.exit_reason,
      `"${(t.trigger_note || "").replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `backtest_${activeId || "report"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        height: standalone ? "100vh" : "100%",
        overflowY: "auto",
        background: standalone ? "#FFFBF6" : "transparent",
        padding: standalone ? 16 : 0,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {/* REPORT HEADER BAR */}
      <div className="panel" style={{ padding: "10px 14px", borderColor: "#F97316", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="mono" style={{ padding: "3px 8px", borderRadius: 6, background: "#EA580C", color: "#FFFFFF", fontSize: 11, fontWeight: 800 }}>
            BACKTEST REPORT
          </span>
          <strong style={{ fontSize: 15, color: "#111114" }}>
            {(runData?.snapshot?.name as string) || "Strategy Analytics & Execution Report"}
          </strong>
          {activeId && (
            <span className="mono" style={{ fontSize: 11, padding: "2px 7px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#9A3412" }}>
              Run #{activeId} · {runData?.duration_ms ?? 0}ms
            </span>
          )}
        </div>

        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
          <select
            className="select mono"
            style={{ fontSize: 11, maxWidth: 250 }}
            value={activeId}
            onChange={(e) => {
              if (e.target.value) onSelectRunId(e.target.value);
            }}
            title="Switch saved Backtest Run"
          >
            {!runsList.length && <option value="">No saved runs yet</option>}
            {runsList.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} · {formatShortINR(r.net_paise)} ({r.created_at.slice(0, 10)})
              </option>
            ))}
          </select>

          <button className="btn" style={{ padding: "4px 9px", fontSize: 11 }} onClick={exportCsv} disabled={!trades.length}>
            <Download size={12} /> Export CSV
          </button>

          {!standalone && activeId && (
            <button
              className="btn"
              style={{ padding: "4px 9px", fontSize: 11, borderColor: "#F97316", color: "#9A3412", background: "#FFF7ED" }}
              onClick={() => window.open(`/?bt_report=${encodeURIComponent(activeId)}`, "_blank", "noopener")}
              title="Open detailed report in a dedicated browser tab"
            >
              <ExternalLink size={12} /> New Browser Tab
            </button>
          )}

          {onBackToBuilder && (
            <button className="btn btn-primary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={onBackToBuilder}>
              <ArrowLeft size={12} /> Strategy Builder
            </button>
          )}
        </div>
      </div>

      {!runData || !metrics ? (
        <div className="panel" style={{ padding: 28, textAlign: "center", color: "#4B5563" }}>
          <BarChart3 size={28} color="#EA580C" style={{ marginBottom: 8 }} />
          <div style={{ fontWeight: 700, fontSize: 14, color: "#111114" }}>No Backtest Run Loaded Yet</div>
          <div style={{ fontSize: 12, marginTop: 4 }}>Build &amp; run a strategy in Strategy Builder to see complete leg-level MFE/MAE, expiry breakdown, and equity analytics here.</div>
        </div>
      ) : (
        <>
          {/* 12 INSTITUTIONAL KPI SUMMARY CARDS */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
            {[
              { label: "Net Profit (Post Taxes)", val: formatShortINR(metrics.net_paise), sub: `Gross: ${formatShortINR(metrics.gross_paise)}`, color: metrics.net_paise >= 0 ? "#059669" : "#DC2626" },
              { label: "Taxes & Slippage", val: formatShortINR(-metrics.total_charges_paise), sub: "Brokerage+STT+NSE+GST+Slip", color: "#DC2626" },
              { label: "Profit Factor", val: String(metrics.profit_factor), sub: `Expectancy: ${formatShortINR(metrics.expectancy_paise)}/leg`, color: metrics.profit_factor >= 1.2 ? "#059669" : "#EA580C" },
              { label: "Max Drawdown", val: formatShortINR(-metrics.max_drawdown_paise), sub: `Return / DD: ${metrics.return_to_dd_ratio ?? 0}x`, color: "#DC2626" },
              { label: "Trade Win Rate", val: `${metrics.win_rate_pct}%`, sub: `${metrics.wins} Wins / ${metrics.losses} Losses (${metrics.total_trades} legs)`, color: "#111114" },
              { label: "Day / Expiry Win Rate", val: `${metrics.day_win_rate_pct ?? 0}%`, sub: `${metrics.win_days ?? 0} W / ${metrics.loss_days ?? 0} L (${metrics.total_days ?? dailyRows.length} sessions)`, color: "#EA580C" },
              { label: "Sharpe · Sortino", val: `${metrics.sharpe_ratio ?? 0} · ${metrics.sortino_ratio ?? 0}`, sub: `Avg Day: ${formatShortINR(metrics.avg_day_paise)}`, color: "#111114" },
              { label: "Avg Win vs Avg Loss", val: `${formatShortINR(metrics.avg_win_paise)}`, sub: `Avg Loss: ${formatShortINR(metrics.avg_loss_paise)} · Streaks: ${metrics.max_win_streak ?? 0}W / ${metrics.max_loss_streak ?? 0}L`, color: "#059669" },
              { label: "Best Day vs Worst Day", val: `${formatShortINR(metrics.best_day_paise)}`, sub: `Worst Day: ${formatShortINR(metrics.worst_day_paise)}`, color: "#059669" },
            ].map((k) => (
              <div key={k.label} className="panel" style={{ padding: "9px 11px", background: "#FFFFFF" }}>
                <div style={{ fontSize: 10.5, color: "#6B7280", fontWeight: 600 }}>{k.label}</div>
                <div className="mono" style={{ fontSize: 15, fontWeight: 800, color: k.color, marginTop: 2 }}>{k.val}</div>
                <div className="mono" style={{ fontSize: 10, color: "#4B5563", marginTop: 2 }}>{k.sub}</div>
              </div>
            ))}
          </div>

          {/* SUB-TAB RIBBON */}
          <div className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, borderBottom: "1px solid #EFE3D4", paddingBottom: 8 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {([
                  { id: "EQUITY", label: "Equity & Drawdown Curve" },
                  { id: "DAYS", label: `Expiry / Day-by-Day (${dailyRows.length})` },
                  { id: "TRADES", label: `All Legs · MFE/MAE & Timings (${trades.length})` },
                  { id: "SPEC", label: "Strategy Spec & Rules" },
                ] as const).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 7,
                      border: "1px solid #EFE3D4",
                      background: tab === t.id ? "#EA580C" : "#FFFBF6",
                      color: tab === t.id ? "#FFFFFF" : "#111114",
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }} className="mono">
                {exitCounts.map(([reason, cnt]) => (
                  <span key={reason} style={{ fontSize: 10.5, padding: "2px 7px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#9A3412" }}>
                    {reason}: <strong>{cnt}</strong>
                  </span>
                ))}
              </div>
            </div>

            {/* TAB 1: REAL EQUITY & DRAWDOWN CURVE */}
            {tab === "EQUITY" && (
              <div style={{ display: "grid", gap: 10 }}>
                <div style={{ padding: 12, borderRadius: 10, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, marginBottom: 6 }} className="mono">
                    <strong><TrendingUp size={13} color="#EA580C" style={{ verticalAlign: "middle", marginRight: 5 }} />Real Vault Equity Curve (Top) &amp; Underwater Drawdown (Bottom)</strong>
                    <span>Peak: {formatINR(Math.round(chartSvg.maxV * 100))} · Worst DD: {formatShortINR(Math.round(chartSvg.minDd * 100))}</span>
                  </div>
                  <svg viewBox="0 0 760 205" style={{ width: "100%", height: 260, background: "#FFFFFF", borderRadius: 8, border: "1px solid #F4EDE4" }}>
                    <line x1="12" y1={chartSvg.zeroY} x2="748" y2={chartSvg.zeroY} stroke="#D1D5DB" strokeDasharray="4 4" strokeWidth="1" />
                    <path d={chartSvg.eqPath} fill="none" stroke="#EA580C" strokeWidth="2.4" />
                    <line x1="12" y1="144" x2="748" y2="144" stroke="#E5E7EB" strokeWidth="1" />
                    <path d={chartSvg.ddPath} fill="none" stroke="#DC2626" strokeWidth="1.6" />
                  </svg>
                </div>
              </div>
            )}

            {/* TAB 2: DAY / EXPIRY BREAKDOWN */}
            {tab === "DAYS" && (
              <div style={{ maxHeight: 460, overflow: "auto" }}>
                <table className="grid mono" style={{ fontSize: 11 }}>
                  <thead>
                    <tr>
                      <th>Session Date</th>
                      <th>Expiry</th>
                      <th>Spot Open→Close</th>
                      <th>Legs Traded</th>
                      <th>Highest Intraday Profit</th>
                      <th>Deepest Intraday Loss</th>
                      <th>Gross ₹</th>
                      <th>Charges ₹</th>
                      <th>Net ₹</th>
                      <th>Exit Reasons</th>
                      <th>Option Chain</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyRows.map((d) => (
                      <tr key={d.date}>
                        <td>
                          <strong>{d.date}</strong>{" "}
                          {d.is_expiry_day && (
                            <span style={{ fontSize: 9.5, padding: "1px 4px", borderRadius: 4, background: "#FFEDD5", color: "#9A3412", fontWeight: 700 }}>
                              EXPIRY
                            </span>
                          )}
                        </td>
                        <td>{d.expiry || "-"}</td>
                        <td>
                          {d.open_spot_paise ? Math.round(d.open_spot_paise / 100) : "-"} → {d.close_spot_paise ? Math.round(d.close_spot_paise / 100) : "-"}
                        </td>
                        <td>{d.trades}</td>
                        <td style={{ color: "#059669", fontWeight: 700 }}>{formatShortINR(d.max_profit_paise)}</td>
                        <td style={{ color: "#DC2626", fontWeight: 700 }}>{formatShortINR(d.max_loss_paise)}</td>
                        <td>{formatShortINR(d.gross_paise)}</td>
                        <td style={{ color: "#DC2626" }}>{formatShortINR(-d.charges_paise)}</td>
                        <td style={{ color: d.net_paise >= 0 ? "#059669" : "#DC2626", fontWeight: 800 }}>
                          {d.net_paise >= 0 ? "+" : ""}{formatShortINR(d.net_paise)}
                        </td>
                        <td style={{ color: "#EA580C" }}>{d.exit_reasons.join(", ")}</td>
                        <td>
                          <button
                            className="btn"
                            style={{ padding: "2px 7px", fontSize: 10, borderColor: "#F97316", color: "#9A3412", background: "#FFFBF6" }}
                            onClick={() =>
                              setInspector({
                                kind: "CHAIN",
                                underlying: reportUnderlying,
                                expiry: d.expiry || d.date,
                                atIst: `${d.date}T09:30`,
                              })
                            }
                          >
                            ⛓ Chain 09:30
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* TAB 3: FULL PER-LEG EXECUTION LEDGER WITH MFE / MAE & TIMINGS */}
            {tab === "TRADES" && (
              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 7, padding: "4px 9px", flex: "1 1 220px" }}>
                    <Search size={12} color="#6B7280" />
                    <input
                      value={tradeFilter}
                      onChange={(e) => setTradeFilter(e.target.value)}
                      placeholder="Filter by leg, strike, date, note..."
                      style={{ border: "none", background: "transparent", outline: "none", fontSize: 11.5, width: "100%" }}
                    />
                  </div>
                  <select className="select mono" style={{ fontSize: 11 }} value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)}>
                    <option value="ALL">All Exit Reasons</option>
                    {exitCounts.map(([r]) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </div>

                <div style={{ maxHeight: 460, overflow: "auto" }}>
                  <table className="grid mono" style={{ fontSize: 10.5 }}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Leg (Strat)</th>
                        <th>Strike</th>
                        <th>Expiry</th>
                        <th>Entry Time (IST)</th>
                        <th>Exit Time (IST)</th>
                        <th>Spot In→Out</th>
                        <th>Prem In→Out</th>
                        <th>Highest Profit (MFE)</th>
                        <th>Deepest Loss (MAE)</th>
                        <th>Charges</th>
                        <th>Net ₹</th>
                        <th>Reason / Trigger Note</th>
                        <th>Inspect</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTrades.map((tr, i) => {
                        const strikeNum = Math.round(tr.strike_paise / 100);
                        const contractObj: OptionContractTarget = {
                          underlying: reportUnderlying,
                          expiry: tr.expiry,
                          strike: strikeNum,
                          option_type: tr.option_type,
                          entry_time_ist: tr.entry_time_ist,
                          exit_time_ist: tr.exit_time_ist,
                          entry_price: Number((tr.entry_paise / 100).toFixed(2)),
                          exit_price: Number((tr.exit_paise / 100).toFixed(2)),
                        };
                        return (
                          <tr key={`${tr.leg_id}_${tr.entry_ts_us}_${i}`}>
                            <td>{i + 1}</td>
                            <td>
                              <strong style={{ color: tr.side === "SELL" ? "#DC2626" : "#059669" }}>
                                {tr.side} {tr.option_type}
                              </strong>{" "}
                              <span style={{ color: "#6B7280" }}>({tr.leg_id})</span>
                            </td>
                            <td>
                              <button
                                onClick={() => setInspector({ kind: "CHART", contract: contractObj, trade: tr })}
                                style={{ border: "1px solid #FED7AA", background: "#FFFBF6", borderRadius: 5, padding: "1px 6px", fontWeight: 800, cursor: "pointer", color: "#111114" }}
                                title="Open Option Contract Historical Chart"
                              >
                                {strikeNum} 📈
                              </button>
                            </td>
                            <td>{tr.expiry}</td>
                            <td>{tr.entry_time_ist || "-"}</td>
                            <td>{tr.exit_time_ist || "-"}</td>
                            <td>
                              {tr.entry_spot_paise ? Math.round(tr.entry_spot_paise / 100) : "-"}→{tr.exit_spot_paise ? Math.round(tr.exit_spot_paise / 100) : "-"}
                            </td>
                            <td>{(tr.entry_paise / 100).toFixed(1)}→{(tr.exit_paise / 100).toFixed(1)}</td>
                            <td style={{ color: "#059669" }}>
                              <strong>{formatShortINR(tr.max_profit_paise)}</strong>
                              {tr.max_profit_time_ist ? <div style={{ fontSize: 9.5, color: "#6B7280" }}>@ {tr.max_profit_time_ist.slice(11)}</div> : null}
                            </td>
                            <td style={{ color: "#DC2626" }}>
                              <strong>{formatShortINR(tr.max_loss_paise)}</strong>
                              {tr.max_loss_time_ist ? <div style={{ fontSize: 9.5, color: "#6B7280" }}>@ {tr.max_loss_time_ist.slice(11)}</div> : null}
                            </td>
                            <td style={{ color: "#DC2626" }}>{formatShortINR(-tr.charges_paise)}</td>
                            <td style={{ color: tr.net_paise >= 0 ? "#059669" : "#DC2626", fontWeight: 800 }}>
                              {tr.net_paise >= 0 ? "+" : ""}{formatShortINR(tr.net_paise)}
                            </td>
                            <td>
                              <span style={{ color: "#EA580C", fontWeight: 700 }}>{tr.entry_reason} → {tr.exit_reason}</span>
                              {tr.trigger_note && <div style={{ fontSize: 9.5, color: "#4B5563" }}>{tr.trigger_note}</div>}
                            </td>
                            <td>
                              <div style={{ display: "flex", gap: 4 }}>
                                <button
                                  className="btn"
                                  style={{ padding: "2px 6px", fontSize: 10, borderColor: "#EA580C", color: "#9A3412", background: "#FFF7ED" }}
                                  onClick={() => setInspector({ kind: "CHART", contract: contractObj, trade: tr })}
                                >
                                  Chart
                                </button>
                                <button
                                  className="btn"
                                  style={{ padding: "2px 6px", fontSize: 10 }}
                                  onClick={() =>
                                    setInspector({
                                      kind: "CHAIN",
                                      underlying: reportUnderlying,
                                      expiry: tr.expiry,
                                      atIst: tr.entry_time_ist ? tr.entry_time_ist.slice(0, 16).replace(" ", "T") : `${tr.expiry}T09:30`,
                                      highlightStrike: strikeNum,
                                    })
                                  }
                                >
                                  Chain
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 4: STRATEGY SNAPSHOT */}
            {tab === "SPEC" && (
              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                  <Layers size={14} color="#EA580C" /> Exact Strategy / DAG Definition Used for This Run
                </div>
                <pre className="mono" style={{ padding: 12, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", fontSize: 11, overflow: "auto", maxHeight: 420 }}>
                  {JSON.stringify(runData.snapshot || {}, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* INLINE OPTION CONTRACT CHART / HISTORICAL OPTION CHAIN INSPECTOR */}
          {inspector && (
            <div className="panel" style={{ padding: 12, borderColor: "#EA580C", display: "grid", gap: 10, background: "#FFFFFF" }}>
              {inspector.kind === "CHART" ? (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <LineChart size={15} color="#EA580C" />
                      <strong className="mono" style={{ fontSize: 13 }}>
                        {inspector.contract.underlying} {inspector.contract.expiry} {inspector.contract.strike} {inspector.contract.option_type}
                      </strong>
                      {inspector.trade && (
                        <span className="mono" style={{ fontSize: 10.5, padding: "2px 8px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#9A3412" }}>
                          {inspector.trade.side} In {inspector.trade.entry_time_ist?.slice(11)} @ ₹{(inspector.trade.entry_paise / 100).toFixed(1)} → Out{" "}
                          {inspector.trade.exit_time_ist?.slice(11)} @ ₹{(inspector.trade.exit_paise / 100).toFixed(1)} · MFE {formatShortINR(inspector.trade.max_profit_paise)} · MAE {formatShortINR(inspector.trade.max_loss_paise)}
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                      {(["1m", "5m", "15m"] as const).map((tf) => (
                        <button
                          key={tf}
                          className="mono"
                          onClick={() => setInspTf(tf)}
                          style={{
                            padding: "3px 8px",
                            borderRadius: 6,
                            border: "1px solid #EFE3D4",
                            background: inspTf === tf ? "#EA580C" : "#FFFBF6",
                            color: inspTf === tf ? "#FFFFFF" : "#111114",
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          {tf}
                        </button>
                      ))}
                      <button
                        className="btn"
                        style={{ padding: "3px 8px", fontSize: 11 }}
                        onClick={() =>
                          setInspector({
                            kind: "CHAIN",
                            underlying: inspector.contract.underlying,
                            expiry: inspector.contract.expiry,
                            atIst: inspector.contract.entry_time_ist ? inspector.contract.entry_time_ist.slice(0, 16).replace(" ", "T") : `${inspector.contract.expiry}T09:30`,
                            highlightStrike: inspector.contract.strike,
                          })
                        }
                      >
                        ⛓ Chain @ Entry
                      </button>
                      {onOpenOptionChart && (
                        <button
                          className="btn btn-primary"
                          style={{ padding: "3px 9px", fontSize: 11 }}
                          onClick={() => onOpenOptionChart(inspector.contract)}
                        >
                          Open on Main Chart
                        </button>
                      )}
                      <button className="btn" style={{ padding: "3px 6px" }} onClick={() => setInspector(null)}>
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                  {inspLoading ? (
                    <div className="mono" style={{ padding: 24, textAlign: "center", color: "#6B7280", fontSize: 12 }}>
                      Loading historical option bars from Parquet Vault...
                    </div>
                  ) : inspCandles.length > 0 ? (
                    <StudioChartsCanvas candles={inspCandles} indicatorValues={[]} theme={REPORT_CHART_THEME} height={310} showOiPane={true} />
                  ) : (
                    <div className="mono" style={{ padding: 18, textAlign: "center", color: "#9A3412", background: "#FFF7ED", borderRadius: 8, fontSize: 11.5 }}>
                      No Vault candles returned for {inspector.contract.underlying} {inspector.contract.expiry} {inspector.contract.strike} {inspector.contract.option_type} ({inspTf}).
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                    <div className="mono" style={{ fontSize: 11.5, color: "#9A3412", fontWeight: 700 }}>
                      <TrendingUp size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
                      Historical Option Chain Replay · {inspector.underlying} Expiry {inspector.expiry} @ {inspector.atIst} IST (Click any Strike LTP to view chart)
                    </div>
                    {onOpenHistoricalChain && (
                      <button
                        className="btn btn-primary"
                        style={{ padding: "3px 9px", fontSize: 11 }}
                        onClick={() =>
                          onOpenHistoricalChain({
                            underlying: inspector.underlying,
                            expiry: inspector.expiry,
                            atIst: inspector.atIst,
                            highlightStrike: inspector.highlightStrike,
                          })
                        }
                      >
                        Open in Main Workstation
                      </button>
                    )}
                  </div>
                  <OptionChainPopout
                    key={`${inspector.underlying}_${inspector.expiry}_${inspector.atIst}_${inspector.highlightStrike || ""}`}
                    underlying={inspector.underlying}
                    oaStatus={null}
                    initialFocus={{
                      mode: "HISTORICAL",
                      underlying: inspector.underlying,
                      expiry: inspector.expiry,
                      atIst: inspector.atIst,
                      highlightStrike: inspector.highlightStrike,
                    }}
                    onPickStrikeOrder={() => {}}
                    onOpenOptionChart={(contract) => setInspector({ kind: "CHART", contract })}
                    onClose={() => setInspector(null)}
                  />
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
