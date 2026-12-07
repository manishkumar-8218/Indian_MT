import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { BarChart3, Bot, BookmarkPlus, ChevronRight, Database, Grid2X2, KeyRound, Layers3, Search, Send, Sparkles, X, Box, Download } from "lucide-react";
import { oaApi, type OpenAlgoFeature } from "../../shared/api";

const WORKSPACES = [
  { id: "workstation", label: "Market & Data", icon: Layers3 },
  { id: "backtest_report", label: "Backtest Report", icon: BarChart3 },
  { id: "charts", label: "Chart Trading", icon: Grid2X2 },
  { id: "options", label: "Options & Vol", icon: BarChart3 },
  { id: "algo", label: "Algo · Flow · Python", icon: Send },
  { id: "portfolio", label: "Historify · Sandbox", icon: Box },
  { id: "ops", label: "Brokers · Books · Ops", icon: KeyRound },
] as const;

const QUICK_TOOLS = [
  { id: "vault", label: "Parquet Vault Inventory", icon: Database },
  { id: "downloader", label: "Historical Data Downloads", icon: Download },
  { id: "watchlists", label: "Watchlists & Data Sync", icon: BookmarkPlus },
  { id: "chain", label: "Option Chain", icon: Layers3 },
  { id: "backtest", label: "Strategy & Backtest", icon: BarChart3 },
  { id: "orders", label: "Orders & Books", icon: Send },
  { id: "brokers", label: "Broker & Data Connections", icon: KeyRound },
  { id: "surface3d", label: "3D Market Surface", icon: Box },
] as const;

// Routes already reachable from one of the primary workspaces are omitted from
// More tools so the sidebar has one canonical home for each capability.
const PRIMARY_WORKSPACE_ROUTES = new Set([
  "/dashboard", "/broker", "/setup", "/login", "/broker/config", "/master-contract", "/apikey", "/profile", "/positions", "/orderbook", "/tradebook", "/holdings", "/action-center", "/pnl-tracker", "/alerts", "/telegram", "/admin", "/logs", "/health", "/playground", "/websocket/test",
  "/trading", "/scalping", "/optionchain", "/historify/charts",
  "/gex", "/strikeprofile", "/gammadensity", "/volsurface", "/ivsmile", "/ivchart", "/oitracker", "/oirange", "/oiprofile", "/maxpain", "/straddle", "/straddlepnl", "/arbitrage", "/strategybuilder", "/strategybuilder/portfolio",
  "/flow", "/python", "/strategy", "/chartink", "/platforms", "/tradingview", "/gocharting", "/agent",
  "/historify", "/portfolio-backtester", "/sip-backtester", "/portfolio-analyzer", "/sector-rotation", "/sandbox", "/sandbox/mypnl", "/sandbox/calculator", "/sandbox/commissions",
]);

export function UnifiedToolsSidebar({
  open,
  activeSuite,
  onClose,
  onSelectSuite,
  onSelectRoute,
  onOpenPanel,
  onOpenGemini,
}: {
  open: boolean;
  activeSuite: string;
  onClose: () => void;
  onSelectSuite: (suite: string) => void;
  onSelectRoute: (route: string, title: string) => void;
  onOpenPanel: (panel: "vault" | "watchlists" | "downloader" | "orders" | "brokers" | "surface3d" | "chain" | "backtest" | "copilot") => void;
  onOpenGemini: () => void;
}) {
  const [query, setQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [features, setFeatures] = useState<OpenAlgoFeature[]>([]);
  const [featuresLoading, setFeaturesLoading] = useState(false);
  const q = query.trim().toLowerCase();
  useEffect(() => {
    if (!open) return;
    setFeaturesLoading(true);
    oaApi.features().then((r) => setFeatures(r.features || [])).catch(() => setFeatures([])).finally(() => setFeaturesLoading(false));
  }, [open]);
  const featureGroups = useMemo(() => {
    const visible = features.filter((tool) => !PRIMARY_WORKSPACE_ROUTES.has(tool.route) && (!q || `${tool.category} ${tool.name} ${tool.desc} ${tool.route}`.toLowerCase().includes(q)));
    const groups = new Map<string, OpenAlgoFeature[]>();
    for (const tool of visible) groups.set(tool.category, [...(groups.get(tool.category) || []), tool]);
    return [...groups.entries()].map(([label, tools]) => ({ id: label, label, tools })).filter((group) => group.tools.length > 0);
  }, [features, q]);
  const visibleWorkspaces = WORKSPACES.filter((item) => !q || item.label.toLowerCase().includes(q));
  const visibleQuickTools = QUICK_TOOLS.filter((item) => !q || item.label.toLowerCase().includes(q));

  if (!open) return null;
  const choose = (callback: () => void) => { callback(); onClose(); };
  const sectionStyle: CSSProperties = { display: "grid", gap: 4, marginBottom: 15 };
  const headingStyle: CSSProperties = { margin: "0 0 4px", padding: "0 9px", fontSize: 10, letterSpacing: ".08em", textTransform: "uppercase", color: "#9A3412", fontWeight: 800 };
  const buttonStyle: CSSProperties = { width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, border: "1px solid transparent", borderRadius: 8, background: "transparent", color: "#292524", padding: "8px 9px", fontSize: 12, textAlign: "left", cursor: "pointer" };

  return (
    <div role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} style={{ position: "fixed", zIndex: 1200, inset: 0, background: "rgba(28,25,23,.28)", animation: "imt-tools-overlay-in .16s ease-out both" }}>
      <aside role="dialog" aria-modal="true" aria-label="All tools" style={{ width: "min(350px, 92vw)", height: "100%", display: "flex", flexDirection: "column", background: "#FFFCF8", borderRight: "1px solid #F0DCC8", boxShadow: "12px 0 36px rgba(41,37,36,.16)", animation: "imt-tools-drawer-in .23s cubic-bezier(.2,.8,.2,1) both", transformOrigin: "left center" }}>
        <header style={{ padding: "15px 14px 12px", borderBottom: "1px solid #F0E5DA", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div>
            <strong style={{ fontSize: 15 }}>All tools</strong>
            <div style={{ fontSize: 11, color: "#78716C", marginTop: 2 }}>One Indian MT workspace</div>
          </div>
          <button className="btn" aria-label="Close tools" onClick={onClose} style={{ padding: "5px 7px" }}><X size={15} /></button>
        </header>
        <label style={{ margin: 12, display: "flex", alignItems: "center", gap: 7, border: "1px solid #E9DCCF", borderRadius: 9, padding: "7px 9px", background: "white" }}>
          <Search size={14} color="#78716C" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a tool or workspace" aria-label="Search all tools" style={{ minWidth: 0, flex: 1, border: 0, outline: 0, background: "transparent", fontSize: 12 }} />
          {query && <button onClick={() => setQuery("")} aria-label="Clear search" style={{ border: 0, background: "none", color: "#78716C", cursor: "pointer" }}>×</button>}
        </label>
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 10px 14px" }}>
          {visibleWorkspaces.length > 0 && <section style={sectionStyle}>
            <h3 style={headingStyle}>Main workspaces</h3>
            {visibleWorkspaces.map((item) => {
              const Icon = item.icon;
              return <button key={item.id} onClick={() => choose(() => onSelectSuite(item.id))} style={{ ...buttonStyle, background: activeSuite === item.id ? "#FFF0E3" : "transparent", borderColor: activeSuite === item.id ? "#FED7AA" : "transparent", color: activeSuite === item.id ? "#9A3412" : "#292524", fontWeight: activeSuite === item.id ? 700 : 500 }}><span style={{ display: "flex", alignItems: "center", gap: 9 }}><Icon size={15} />{item.label}</span><ChevronRight size={14} color="#A8A29E" /></button>;
            })}
          </section>}

          {visibleQuickTools.length > 0 && <section style={sectionStyle}>
            <h3 style={headingStyle}>Quick tools</h3>
            {visibleQuickTools.map((item) => {
              const Icon = item.icon;
              return <button key={item.id} onClick={() => choose(() => onOpenPanel(item.id))} style={buttonStyle}><span style={{ display: "flex", alignItems: "center", gap: 9 }}><Icon size={15} />{item.label}</span><ChevronRight size={14} color="#A8A29E" /></button>;
            })}
          </section>}

          <section style={sectionStyle}>
            <h3 style={headingStyle}>More tools</h3>
            {featuresLoading && <div style={{ padding: "6px 9px", color: "#78716C", fontSize: 11 }}>Loading workspace tools…</div>}
            {featureGroups.map((group) => {
            const expanded = Boolean(q) || expandedGroups.includes(group.id);
            return <div key={group.id}>
              <button aria-expanded={expanded} onClick={() => setExpandedGroups((prev) => prev.includes(group.id) ? prev.filter((id) => id !== group.id) : [...prev, group.id])} style={{ ...buttonStyle, ...headingStyle, display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 9px", borderRadius: 7, background: "#FFF7ED", textAlign: "left", cursor: "pointer" }}>
                <span>{group.label}</span><ChevronRight size={14} style={{ transform: expanded ? "rotate(90deg)" : "none", transition: "transform .15s" }} />
              </button>
              {expanded && group.tools.map((tool) => {
                const label = tool.name.replace(/OpenAlgo/gi, "Indian MT");
                return <button key={tool.route} onClick={() => choose(() => onSelectRoute(tool.route, label))} style={buttonStyle}><span>{label}</span><ChevronRight size={14} color="#A8A29E" /></button>;
              })}
            </div>;
          })}
          </section>

          {(!q || "ai copilot gemini assistant".includes(q)) && <section style={sectionStyle}>
            <h3 style={headingStyle}>AI assistant</h3>
            <button onClick={() => choose(onOpenGemini)} style={{ ...buttonStyle, color: "#6D28D9" }}><span style={{ display: "flex", alignItems: "center", gap: 9 }}><Sparkles size={15} />Ask Gemini</span><ChevronRight size={14} color="#A8A29E" /></button>
            <button onClick={() => choose(() => onOpenPanel("copilot"))} style={buttonStyle}><span style={{ display: "flex", alignItems: "center", gap: 9 }}><Bot size={15} />AI task queue</span><ChevronRight size={14} color="#A8A29E" /></button>
          </section>}

          {q && !visibleWorkspaces.length && !visibleQuickTools.length && !featureGroups.length && !"ai copilot gemini assistant".includes(q) && <div style={{ padding: 12, fontSize: 12, color: "#78716C" }}>No matching tools. Try a shorter search.</div>}
        </div>
        <footer style={{ padding: "10px 14px", borderTop: "1px solid #F0E5DA", color: "#78716C", fontSize: 10.5 }}>Choose a tool to open it in this workspace.</footer>
      </aside>
    </div>
  );
}
