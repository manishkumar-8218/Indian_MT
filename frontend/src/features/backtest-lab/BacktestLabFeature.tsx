import { useEffect, useRef, useState } from "react";
import { AreaSeries, ColorType, createChart, type IChartApi, type UTCTimestamp } from "lightweight-charts";
import { apiFetch, type BacktestRunResponse } from "../../shared/api";
import { formatINR, formatIST } from "../../shared/format";
import type { FeatureProps } from "../../app/featureRegistry";

interface RunSummary {
  id: string;
  created_at: string;
  duration_ms: number;
  metrics: BacktestRunResponse["metrics"];
}

export function BacktestLabFeature({ activeRunId }: FeatureProps) {
  const eqRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(activeRunId);
  const [detail, setDetail] = useState<BacktestRunResponse | null>(null);

  useEffect(() => {
    apiFetch<{ runs: RunSummary[] }>("/backtests")
      .then((r) => {
        setRuns(r.runs);
        if (!selectedId && r.runs.length > 0) setSelectedId(r.runs[0].id);
      })
      .catch(() => {});
  }, [activeRunId]);

  useEffect(() => {
    if (!selectedId) return;
    apiFetch<BacktestRunResponse>(`/backtests/${selectedId}`).then(setDetail).catch(() => {});
  }, [selectedId]);

  useEffect(() => {
    if (!eqRef.current || !detail) return;
    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }
    const chart = createChart(eqRef.current, {
      layout: { background: { type: ColorType.Solid, color: "#FFFFFF" }, textColor: "#111114" },
      grid: { vertLines: { color: "#F4EDE4" }, horzLines: { color: "#F4EDE4" } },
      timeScale: { timeVisible: true },
      height: 220,
    });
    chartRef.current = chart;
    const area = chart.addSeries(AreaSeries, {
      lineColor: "#E3A43A",
      topColor: "rgba(227, 164, 58, 0.25)",
      bottomColor: "rgba(227, 164, 58, 0.01)",
      lineWidth: 2,
    });
    // Deduplicate timestamps if multiple points share second
    const dedup = new Map<number, number>();
    for (const pt of detail.equity) {
      dedup.set(Math.floor(pt.ts_utc_us / 1_000_000), pt.net_paise / 100);
    }
    area.setData(
      Array.from(dedup.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([time, value]) => ({ time: time as UTCTimestamp, value }))
    );
    chart.timeScale().fitContent();
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [detail]);

  const m = detail?.metrics;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="panel" style={{ padding: 12, display: "flex", gap: 10, alignItems: "center" }}>
        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Backtest run:</span>
        <select className="select mono" value={selectedId || ""} onChange={(e) => setSelectedId(e.target.value)}>
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id} · Net {formatINR(r.metrics.net_paise)} · {r.metrics.total_trades} trades ({r.duration_ms}ms)
            </option>
          ))}
        </select>
      </div>

      {m && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
          {[
            { label: "Net P&L", val: formatINR(m.net_paise), color: m.net_paise >= 0 ? "var(--tick-up)" : "var(--tick-down)" },
            { label: "Gross P&L", val: formatINR(m.gross_paise), color: "var(--text-primary)" },
            { label: "Charges & Taxes", val: formatINR(m.total_charges_paise), color: "var(--accent-amber)" },
            { label: "Win Rate", val: `${m.win_rate_pct}% (${m.wins}/${m.total_trades})`, color: "var(--text-primary)" },
            { label: "Profit Factor", val: String(m.profit_factor), color: "var(--text-primary)" },
            { label: "Max Drawdown", val: formatINR(-m.max_drawdown_paise), color: "var(--tick-down)" },
          ].map((k) => (
            <div key={k.label} className="panel" style={{ padding: 10 }}>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{k.label}</div>
              <div className="mono" style={{ fontSize: 16, fontWeight: 600, color: k.color, marginTop: 4 }}>
                {k.val}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="panel" style={{ padding: 8 }}>
        <div ref={eqRef} style={{ width: "100%", height: 220 }} />
      </div>

      {detail && (
        <div className="panel" style={{ padding: 12, maxHeight: 340, overflowY: "auto" }}>
          <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Tradebook ({detail.trades.length})</h4>
          <table className="grid mono">
            <thead>
              <tr>
                <th>Strat</th>
                <th>Leg</th>
                <th>Strike</th>
                <th>Entry IST</th>
                <th>Exit IST</th>
                <th>In ₹</th>
                <th>Out ₹</th>
                <th>Net ₹</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {detail.trades.slice(0, 200).map((t, i) => (
                <tr key={i}>
                  <td>{t.strategy_id}</td>
                  <td>{t.side} {t.option_type}</td>
                  <td>{t.strike_paise / 100}</td>
                  <td>{formatIST(t.entry_ts_us)}</td>
                  <td>{formatIST(t.exit_ts_us)}</td>
                  <td>{(t.entry_paise / 100).toFixed(2)}</td>
                  <td>{(t.exit_paise / 100).toFixed(2)}</td>
                  <td style={{ color: t.net_paise >= 0 ? "var(--tick-up)" : "var(--tick-down)" }}>
                    {formatINR(t.net_paise)}
                  </td>
                  <td>{t.entry_reason} / {t.exit_reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
