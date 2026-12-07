import { useState } from "react";
import {
  Activity,
  Bot,
  Compass,
  GitBranch,
  Search,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { StudioChartsCanvas } from "./StudioChartsCanvas";
import {
  DEMO_OPTION_CHAIN,
  DEMO_WATCHLIST,
  type CandleBar,
  type StudioTemplateMeta,
} from "./templates";

export interface StudioSharedProps {
  meta: StudioTemplateMeta;
  symbol: string;
  onSelectSymbol: (s: string) => void;
  timeframe: string;
  onSelectTimeframe: (tf: string) => void;
  candles: CandleBar[];
  indicatorValues: Array<number | null>;
  dataSource: "LIVE" | "DEMO";
  loadingLive: boolean;
  backtestSummary: {
    run_id: string;
    total_trades: number;
    win_rate_pct: number;
    net_inr: string;
    charges_inr: string;
    profit_factor: number;
    max_dd_inr: string;
  };
  trades: Array<{
    leg_id: string;
    side: string;
    option_type: string;
    strike: number;
    entry: number;
    exit: number;
    qty: number;
    net: number;
    reason: string;
  }>;
  vaultGb: string;
  brokers: Array<{ provider: string; label: string; status: string }>;
}

function PayoffSvg({ spot = 25144 }: { spot?: number }) {
  return (
    <svg viewBox="0 0 420 155" style={{ width: "100%", height: 155 }}>
      <line x1="16" y1="88" x2="404" y2="88" stroke="#EFE3D4" strokeWidth="1" strokeDasharray="3 3" />
      <line x1="210" y1="12" x2="210" y2="142" stroke="#EA580C" strokeWidth="1.2" strokeDasharray="4 3" />
      <path d="M 24 132 L 130 132 L 210 26 L 290 132 L 396 132" fill="none" stroke="#059669" strokeWidth="2.4" />
      <path d="M 24 114 Q 120 112 210 52 Q 300 112 396 114" fill="none" stroke="#EA580C" strokeWidth="1.6" strokeDasharray="5 3" />
      <circle cx="156" cy="88" r="3.5" fill="#DC2626" />
      <circle cx="264" cy="88" r="3.5" fill="#DC2626" />
      <text x="215" y="22" fill="#EA580C" fontSize="10" fontFamily="JetBrains Mono">Spot {spot.toFixed(0)}</text>
      <text x="122" y="148" fill="#4B5563" fontSize="10" fontFamily="JetBrains Mono">BEP 24,890</text>
      <text x="250" y="148" fill="#4B5563" fontSize="10" fontFamily="JetBrains Mono">BEP 25,410</text>
      <text x="24" y="24" fill="#059669" fontSize="10" fontFamily="JetBrains Mono">Max Profit: +Rs 18,450</text>
    </svg>
  );
}

const CARD_STYLE: React.CSSProperties = {
  background: "#FFFFFF",
  border: "1px solid #EFE3D4",
  borderRadius: 10,
  color: "#111114",
};

/* ============================================================================
 * 1. DAYLIGHT SAFFRON DESK — Multi-Pane White Pro Cockpit
 * ========================================================================== */
export function BespokeDeskView(p: StudioSharedProps) {
  const [rightMode, setRightMode] = useState<"CHAIN" | "AI">("CHAIN");
  const [dockTab, setDockTab] = useState<"TRADES" | "STRATEGY" | "VAULT">("TRADES");
  const lastBar = p.candles[p.candles.length - 1];
  const prevBar = p.candles[Math.max(0, p.candles.length - 2)];
  const deltaPct = lastBar && prevBar && prevBar.close > 0 ? ((lastBar.close - prevBar.close) / prevBar.close) * 100 : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#FFFBF6", color: "#111114", fontFamily: "IBM Plex Sans, sans-serif" }}>
      <div style={{ height: 40, borderBottom: "1px solid #EFE3D4", background: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 14px", fontSize: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span className="mono" style={{ fontWeight: 800, color: "#EA580C" }}>IMT // SAFFRON DESK</span>
          <div style={{ display: "flex", gap: 6 }}>
            {p.brokers.map((b, i) => (
              <span key={b.provider} className="mono" style={{ padding: "2px 8px", fontSize: 11, borderRadius: 6, border: "1px solid #EFE3D4", background: i === 0 ? "#FFF7ED" : "#FFFFFF", color: i === 0 ? "#9A3412" : "#111114" }}>
                {b.label}
              </span>
            ))}
          </div>
        </div>
        <span className="mono" style={{ padding: "2px 8px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FDBA74", color: "#EA580C", fontWeight: 700 }}>
          Vault {p.vaultGb} GB · OpenAlgo Ready
        </span>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "210px 1fr 290px", gap: 10, padding: 10 }}>
        <div style={{ ...CARD_STYLE, padding: 10, overflowY: "auto" }}>
          <div className="mono" style={{ fontSize: 11, color: "#EA580C", fontWeight: 700, marginBottom: 8 }}>WATCHLIST</div>
          {DEMO_WATCHLIST.map((w) => (
            <button
              key={w.symbol}
              onClick={() => p.onSelectSymbol(w.symbol)}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "7px 8px",
                marginBottom: 4,
                borderRadius: 7,
                border: p.symbol === w.symbol ? "1px solid #EA580C" : "1px solid #EFE3D4",
                background: p.symbol === w.symbol ? "#FFF7ED" : "#FFFFFF",
                color: "#111114",
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                fontSize: 12,
              }}
            >
              <strong>{w.symbol}</strong>
              <span className="mono" style={{ color: w.chgPct >= 0 ? "#059669" : "#DC2626" }}>{w.price}</span>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <div style={{ ...CARD_STYLE, padding: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                <strong style={{ fontSize: 16 }}>{p.symbol}</strong>
                <span className="mono" style={{ fontWeight: 700, color: deltaPct >= 0 ? "#059669" : "#DC2626" }}>
                  {lastBar ? lastBar.close.toLocaleString("en-IN") : "-"}
                </span>
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                {["1m", "5m", "15m", "1d"].map((tf) => (
                  <button
                    key={tf}
                    onClick={() => p.onSelectTimeframe(tf)}
                    className="mono"
                    style={{
                      padding: "3px 8px",
                      borderRadius: 6,
                      border: "1px solid #EFE3D4",
                      background: p.timeframe === tf ? "#EA580C" : "#FFFBF6",
                      color: p.timeframe === tf ? "#FFFFFF" : "#111114",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>
            <StudioChartsCanvas candles={p.candles} indicatorValues={p.indicatorValues} theme={p.meta.chartTheme} height={260} showOiPane={true} />
          </div>

          <div style={{ ...CARD_STYLE, padding: 10, flex: 1, overflowY: "auto" }}>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              {(["TRADES", "STRATEGY", "VAULT"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setDockTab(t)}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 6,
                    border: "1px solid #EFE3D4",
                    background: dockTab === t ? "#EA580C" : "#FFFBF6",
                    color: dockTab === t ? "#FFFFFF" : "#111114",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="mono" style={{ fontSize: 11.5 }}>
              Net Backtest: <strong style={{ color: "#059669" }}>{p.backtestSummary.net_inr}</strong> · PF {p.backtestSummary.profit_factor} · Trades {p.backtestSummary.total_trades}
            </div>
          </div>
        </div>

        <div style={{ ...CARD_STYLE, padding: 10, overflowY: "auto" }}>
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            {(["CHAIN", "AI"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setRightMode(m)}
                style={{
                  flex: 1,
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: "1px solid #EFE3D4",
                  background: rightMode === m ? "#EA580C" : "#FFFBF6",
                  color: rightMode === m ? "#FFFFFF" : "#111114",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {m === "CHAIN" ? "Option Chain" : "AI MCP"}
              </button>
            ))}
          </div>
          {rightMode === "CHAIN" ? (
            <table className="grid mono" style={{ fontSize: 11 }}>
              <thead><tr><th>CE OI</th><th>CE</th><th>STK</th><th>PE</th><th>PE OI</th></tr></thead>
              <tbody>
                {DEMO_OPTION_CHAIN.map((r) => (
                  <tr key={r.strike}>
                    <td style={{ color: "#059669" }}>{r.ceOiLakh}L</td>
                    <td>{r.ceLtp}</td>
                    <td style={{ fontWeight: 700, background: "#FFF7ED" }}>{r.strike}</td>
                    <td>{r.peLtp}</td>
                    <td style={{ color: "#DC2626" }}>{r.peOiLakh}L</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: 12, color: "#374151" }}>Connected to `indian-mt-mcp` for zero-switching backtests &amp; SQL scans.</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. KAGAZ BROADSHEET — Ivory Editorial + Saffron Ink
 * ========================================================================== */
export function KagazBroadsheetView(p: StudioSharedProps) {
  const [section, setSection] = useState<"RESEARCH" | "LEGS" | "BROKERS">("RESEARCH");
  const lastBar = p.candles[p.candles.length - 1];

  return (
    <div style={{ height: "100%", overflowY: "auto", padding: "18px 26px", background: "#FFFBF6", color: "#111114" }}>
      <div style={{ maxWidth: 1320, margin: "0 auto", display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 14, borderBottom: "2px solid #EA580C" }}>
        <div>
          <span style={{ fontFamily: "Newsreader, Georgia, serif", fontSize: 24, fontWeight: 700 }}>Indian MT</span>
          <span style={{ marginLeft: 12, fontSize: 12.5, color: "#4B5563" }}>
            Quantitative Broadsheet · {p.dataSource === "LIVE" ? `${p.vaultGb} GB Vault` : "Demo"}
          </span>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "center", fontSize: 12.5 }}>
          {(["RESEARCH", "LEGS", "BROKERS"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setSection(tab)}
              style={{
                background: "transparent",
                border: "none",
                borderBottom: section === tab ? "2px solid #EA580C" : "2px solid transparent",
                color: section === tab ? "#EA580C" : "#374151",
                fontWeight: 700,
                paddingBottom: 4,
                cursor: "pointer",
              }}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxWidth: 1320, margin: "18px auto 0", display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 20 }}>
        <div style={{ ...CARD_STYLE, padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select value={p.symbol} onChange={(e) => p.onSelectSymbol(e.target.value)} className="select mono">
                {DEMO_WATCHLIST.map((w) => (
                  <option key={w.symbol} value={w.symbol}>{w.symbol}</option>
                ))}
              </select>
              <span style={{ fontSize: 17, fontWeight: 700 }}>Spot {lastBar ? lastBar.close.toLocaleString("en-IN") : "-"}</span>
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {["1m", "5m", "15m", "1d"].map((tf) => (
                <button
                  key={tf}
                  onClick={() => p.onSelectTimeframe(tf)}
                  className="mono"
                  style={{
                    padding: "3px 8px",
                    fontSize: 11,
                    border: "1px solid #EFE3D4",
                    background: p.timeframe === tf ? "#EA580C" : "#FFFFFF",
                    color: p.timeframe === tf ? "#FFFFFF" : "#111114",
                    cursor: "pointer",
                    borderRadius: 6,
                  }}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
          <StudioChartsCanvas candles={p.candles} indicatorValues={p.indicatorValues} theme={p.meta.chartTheme} height={310} showOiPane={true} />
        </div>

        <div style={{ ...CARD_STYLE, padding: 16, display: "grid", gap: 10, alignContent: "start" }}>
          <strong style={{ color: "#EA580C" }}>Backtest Edge Summary</strong>
          <div className="mono" style={{ display: "grid", gap: 6, fontSize: 12 }}>
            <div>Net Return: <strong style={{ color: "#059669" }}>{p.backtestSummary.net_inr}</strong></div>
            <div>Profit Factor: <strong>{p.backtestSummary.profit_factor}</strong></div>
            <div>Win Rate: <strong>{p.backtestSummary.win_rate_pct}%</strong></div>
            <div>Max Drawdown: <strong style={{ color: "#DC2626" }}>-{p.backtestSummary.max_dd_inr}</strong></div>
            <div>Statutory Charges: <strong>{p.backtestSummary.charges_inr}</strong></div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. GRIDMATRIX PEACH & SNOW — Visual Strategy Matrix + Payoff + Connected DAG
 * ========================================================================== */
export function GridMatrixView(p: StudioSharedProps) {
  const [ceSl, setCeSl] = useState(25);
  const [peSl, setPeSl] = useState(25);
  const [dagCondition, setDagCondition] = useState<"ON_COMBINED_SL" | "ON_TARGET">("ON_COMBINED_SL");
  const lastBar = p.candles[p.candles.length - 1];

  return (
    <div style={{ display: "flex", height: "100%", background: "#FFFBF6", color: "#111114" }}>
      <div style={{ width: 52, borderRight: "1px solid #EFE3D4", background: "#FFFFFF", display: "flex", flexDirection: "column", alignItems: "center", paddingTop: 14, gap: 18 }}>
        <Compass size={19} color="#EA580C" />
        <SlidersHorizontal size={18} color="#374151" />
        <GitBranch size={18} color="#EA580C" />
        <Activity size={18} color="#059669" />
        <ShieldAlert size={18} color="#DC2626" />
      </div>

      <div style={{ flex: 1, minWidth: 0, padding: 12, display: "grid", gridTemplateRows: "minmax(255px, auto) 1fr", gridTemplateColumns: "1.18fr 1fr", gap: 12, overflowY: "auto" }}>
        <div style={{ ...CARD_STYLE, padding: 12, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: "#EA580C" }}>Options Strategy Leg Matrix ({p.symbol})</span>
            <span className="mono" style={{ fontSize: 11, color: "#4B5563" }}>09:20 · 15:15 IST</span>
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            <div className="mono" style={{ display: "grid", gridTemplateColumns: "70px 1fr 110px 100px", gap: 8, alignItems: "center", padding: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 6, fontSize: 11.5 }}>
              <span style={{ color: "#DC2626", fontWeight: 700 }}>SELL CE</span>
              <span>ATM Offset (0) · Weekly-0</span>
              <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                SL% <input type="number" value={ceSl} onChange={(e) => setCeSl(Number(e.target.value))} className="input mono" style={{ width: 46, padding: "2px 4px" }} />
              </label>
              <span style={{ color: "#EA580C" }}>RE_COST x2</span>
            </div>
            <div className="mono" style={{ display: "grid", gridTemplateColumns: "70px 1fr 110px 100px", gap: 8, alignItems: "center", padding: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 6, fontSize: 11.5 }}>
              <span style={{ color: "#059669", fontWeight: 700 }}>SELL PE</span>
              <span>Delta 0.30 · Trail 10/5</span>
              <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
                SL% <input type="number" value={peSl} onChange={(e) => setPeSl(Number(e.target.value))} className="input mono" style={{ width: 46, padding: "2px 4px" }} />
              </label>
              <span style={{ color: "#EA580C" }}>RE_ASAP x1</span>
            </div>
          </div>
          <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
            <span style={{ color: "#4B5563" }}>Wait &amp; Trade: +10% · Move SL to Cost</span>
            <strong style={{ color: "#059669" }}>Net: {p.backtestSummary.net_inr}</strong>
          </div>
        </div>

        <div style={{ ...CARD_STYLE, padding: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
            <span style={{ fontSize: 14, fontWeight: 700 }}>Expiry &amp; T+0 Payoff Curve</span>
            <span className="mono" style={{ fontSize: 11, color: "#4B5563" }}>Δ +0.02 · Θ +1,840 · ν -410</span>
          </div>
          <PayoffSvg spot={lastBar?.close ?? 25144} />
        </div>

        <div style={{ ...CARD_STYLE, padding: 10 }}>
          <StudioChartsCanvas candles={p.candles} indicatorValues={p.indicatorValues} theme={p.meta.chartTheme} height={240} showOiPane={false} />
        </div>

        <div style={{ ...CARD_STYLE, padding: 12, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: "#EA580C" }}>Connected Strategy DAG Flow</span>
            <select value={dagCondition} onChange={(e) => setDagCondition(e.target.value as typeof dagCondition)} className="select mono">
              <option value="ON_COMBINED_SL">Trigger: ON_COMBINED_SL</option>
              <option value="ON_TARGET">Trigger: ON_TARGET</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "14px 4px" }}>
            <div style={{ flex: 1, padding: 12, background: "#FFFBF6", border: "1.5px solid #059669", borderRadius: 8 }}>
              <div className="mono" style={{ fontSize: 10.5, color: "#059669", fontWeight: 700 }}>NODE S1 · ROOT</div>
              <div style={{ fontWeight: 700, marginTop: 4 }}>ATM Straddle</div>
            </div>
            <span className="mono" style={{ color: "#EA580C", fontWeight: 700, fontSize: 11 }}>──{dagCondition}──▶</span>
            <div style={{ flex: 1, padding: 12, background: "#FFF7ED", border: "1.5px solid #EA580C", borderRadius: 8 }}>
              <div className="mono" style={{ fontSize: 10.5, color: "#EA580C", fontWeight: 700 }}>NODE S2 · CHILD</div>
              <div style={{ fontWeight: 700, marginTop: 4 }}>Iron Fly Adjustment</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. PULSE CRISP WHITE ZEN
 * ========================================================================== */
export function PulseMinimalView(p: StudioSharedProps) {
  const [zenMode, setZenMode] = useState<"CHART" | "BACKTEST">("CHART");
  const [showDrawer, setShowDrawer] = useState(true);
  const [cmdQuery, setCmdQuery] = useState("");
  const lastBar = p.candles[p.candles.length - 1];

  return (
    <div style={{ height: "100%", padding: 14, display: "flex", flexDirection: "column", gap: 12, background: "#FFFBF6", color: "#111114" }}>
      <div style={{ ...CARD_STYLE, padding: "8px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <strong style={{ fontSize: 14 }}>Indian <span style={{ color: "#EA580C" }}>MT Zen</span></strong>
          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 7, padding: "4px 10px", width: 250 }}>
            <Search size={13} color="#6B7280" />
            <input
              value={cmdQuery}
              onChange={(e) => setCmdQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && cmdQuery.trim()) {
                  p.onSelectSymbol(cmdQuery.trim().toUpperCase());
                  setCmdQuery("");
                }
              }}
              placeholder="Cmd+K: RELIANCE, NIFTY, TCS..."
              style={{ border: "none", background: "transparent", color: "#111114", outline: "none", fontSize: 12, width: "100%" }}
            />
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {(["CHART", "BACKTEST"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setZenMode(m)}
              style={{
                padding: "5px 12px",
                borderRadius: 7,
                border: "1px solid #EFE3D4",
                background: zenMode === m ? "#EA580C" : "#FFFBF6",
                color: zenMode === m ? "#FFFFFF" : "#111114",
                fontWeight: 600,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {m === "CHART" ? "Market Canvas" : "Backtest & Edge"}
            </button>
          ))}
          <button onClick={() => setShowDrawer((d) => !d)} className="btn">
            {showDrawer ? "Hide Copilot" : "Show Copilot"}
          </button>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "flex", gap: 12 }}>
        <div style={{ ...CARD_STYLE, flex: 1, minWidth: 0, padding: 14, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
              <span style={{ fontSize: 20, fontWeight: 700 }}>{p.symbol}</span>
              <span className="mono" style={{ fontSize: 16, color: "#059669", fontWeight: 700 }}>
                {lastBar ? lastBar.close.toLocaleString("en-IN") : "-"}
              </span>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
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
                    fontSize: 11.5,
                    cursor: "pointer",
                  }}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          {zenMode === "CHART" ? (
            <StudioChartsCanvas candles={p.candles} indicatorValues={p.indicatorValues} theme={p.meta.chartTheme} height={390} showOiPane={false} />
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12, paddingTop: 10 }}>
              <div style={{ padding: 14, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                <div style={{ fontSize: 11.5, color: "#6B7280" }}>Net Profit</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: "#059669" }}>{p.backtestSummary.net_inr}</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                <div style={{ fontSize: 11.5, color: "#6B7280" }}>Win Rate</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700 }}>{p.backtestSummary.win_rate_pct}%</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                <div style={{ fontSize: 11.5, color: "#6B7280" }}>Profit Factor</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: "#EA580C" }}>{p.backtestSummary.profit_factor}</div>
              </div>
              <div style={{ padding: 14, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                <div style={{ fontSize: 11.5, color: "#6B7280" }}>Max Drawdown</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: "#DC2626" }}>-{p.backtestSummary.max_dd_inr}</div>
              </div>
            </div>
          )}
        </div>

        {showDrawer && (
          <div style={{ ...CARD_STYLE, width: 295, padding: 14, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#EA580C", display: "flex", gap: 6, alignItems: "center" }}>
                <Bot size={15} /> Antigravity Copilot
              </div>
              <p style={{ fontSize: 12, color: "#4B5563", lineHeight: 1.5, marginTop: 8 }}>
                Ask Antigravity to test any custom options straddle, equity scanner, or connected DAG across the {p.vaultGb} GB Parquet Vault.
              </p>
            </div>
            <div style={{ padding: 10, borderRadius: 8, background: "#FFF7ED", border: "1px solid #FDBA74", fontSize: 11.5, color: "#9A3412" }}>
              Sandbox &amp; OpenAlgo 39 Brokers Ready
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * LAYOUT BLUEPRINT / ARCHITECTURE COMPARISON VIEW (White + Orange Daylight)
 * ========================================================================== */
export function BlueprintComparisonView({ meta }: { meta: StudioTemplateMeta }) {
  return (
    <div style={{ height: "100%", overflowY: "auto", padding: 24, background: "#FFFBF6", color: "#111114", fontFamily: "IBM Plex Sans, sans-serif" }}>
      <div style={{ maxWidth: 1120, margin: "0 auto", display: "grid", gap: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "1px solid #EFE3D4", paddingBottom: 14 }}>
          <div>
            <div className="mono" style={{ fontSize: 11, color: "#EA580C", fontWeight: 700 }}>LAYOUT BLUEPRINT &amp; TOKENS</div>
            <h2 style={{ margin: "4px 0", fontSize: 22 }}>{meta.name} — {meta.tagline}</h2>
            <div style={{ color: "#4B5563", fontSize: 13 }}>{meta.bestFor}</div>
          </div>
          <span className="mono" style={{ fontSize: 11.5, padding: "4px 10px", background: "#FFF7ED", border: "1px solid #FDBA74", color: "#9A3412", borderRadius: 6 }}>
            {meta.modeLabel}
          </span>
        </div>

        <div style={{ ...CARD_STYLE, padding: 16 }}>
          <div className="mono" style={{ fontSize: 11, color: "#6B7280", marginBottom: 8 }}>SPATIAL WIREFRAME ARCHITECTURE</div>
          <pre className="mono" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "#111114", overflowX: "auto" }}>
            {meta.asciiLayout}
          </pre>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div style={{ ...CARD_STYLE, padding: 16 }}>
            <div className="mono" style={{ fontSize: 11, color: "#6B7280", marginBottom: 10 }}>STRUCTURAL ZONES</div>
            <div style={{ display: "grid", gap: 8 }}>
              {meta.zones.map((z) => (
                <div key={z.zone} style={{ padding: 10, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, fontSize: 12.5 }}>
                    <span>{z.zone}</span>
                    <span className="mono" style={{ color: "#EA580C", fontSize: 11 }}>{z.ratio}</span>
                  </div>
                  <div style={{ fontSize: 12, color: "#4B5563", marginTop: 3 }}>{z.purpose}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ ...CARD_STYLE, padding: 16 }}>
            <div className="mono" style={{ fontSize: 11, color: "#6B7280", marginBottom: 10 }}>DESIGN SYSTEM PALETTE &amp; TYPE</div>
            <div style={{ display: "grid", gap: 8 }}>
              {meta.palette.map((c) => (
                <div key={c.hex} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ width: 28, height: 22, borderRadius: 4, background: c.hex, border: "1px solid #EFE3D4" }} />
                  <span style={{ fontSize: 12.5, flex: 1 }}>{c.name}</span>
                  <code className="mono" style={{ fontSize: 11.5, color: "#4B5563" }}>{c.hex}</code>
                </div>
              ))}
            </div>
            <div className="mono" style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid #EFE3D4", fontSize: 11.5, color: "#4B5563" }}>
              Display: {meta.fonts.display} · UI: {meta.fonts.ui} · Numeric: {meta.fonts.mono}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
