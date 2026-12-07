import { useEffect, useState, type PointerEvent } from "react";
import {
  BarChart3,
  BookmarkPlus,
  Bot,
  Box,
  Download,
  ExternalLink,
  Grid,
  KeyRound,
  LogOut,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  Pencil,
  Check,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  apiFetch,
  backtestApi,
  execApi,
  oaApi,
  optionMarketApi,
  syncApi,
  type BacktestRunResponse,
  type BrokerProfile,
  type ExecutionStatus,
  type OpenAlgoStatus,
  type OptionContractTarget,
  type UnifiedExecutionMode,
} from "../../shared/api";
import { formatINR } from "../../shared/format";
import { StudioChartsCanvas } from "../../studio/StudioChartsCanvas";
import { QuantSurface3D } from "../../studio/QuantSurface3D";
import {
  DEMO_BACKTEST,
  DEMO_WATCHLIST,
  generateDemoCandles,
  type CandleBar,
} from "../../studio/templates";
import { BacktestReportWorkspace } from "./BacktestReportWorkspace";
import {
  BrokerHubPopout,
  OpenAlgoSuitePopout,
  OpenAlgoWorkspacePopout,
  OptionChainPopout,
} from "./OpenAlgoPopouts";
import { OrdersWorkspace } from "./OrdersWorkspace";
import { StrategyBuilderPanel } from "./StrategyBuilderPanel";
import { WatchlistsPanel } from "./WatchlistsPanel";
import { UnifiedToolsSidebar } from "./UnifiedToolsSidebar";
import { UniversalDownloadCenter } from "../data-vault/UniversalDownloadCenter";
import { VaultInventoryPanel } from "../data-vault/VaultInventoryPanel";

type IndicatorChoice = "none" | "vwap" | "ema:20" | "sma:50" | "rsi:14";
type HistorySpan = "1M" | "3M" | "1Y" | "ALL";

type DockPanel =
  | "vault"
  | "downloader"
  | "watchlists"
  | "brokers"
  | "orders"
  | "chain"
  | "backtest"
  | "surface3d"
  | "suite"
  | "oaworkspace"
  | "copilot";

type SuiteMode =
  | "workstation"
  | "backtest_report"
  | "charts"
  | "options"
  | "algo"
  | "portfolio"
  | "ops";

const SUITE_DEFINITIONS: Array<{
  id: SuiteMode;
  label: string;
  defaultRoute: string;
  defaultTitle: string;
  tabs: Array<{ route: string; label: string }>;
}> = [
    {
      id: "workstation",
      label: "Workstation (Vault + Backtest)",
      defaultRoute: "/dashboard",
      defaultTitle: "Indian MT Workstation",
      tabs: [],
    },
    {
      id: "backtest_report",
      label: "Backtest Report",
      defaultRoute: "/dashboard",
      defaultTitle: "Full Strategy Backtest Report",
      tabs: [],
    },
    {
      id: "charts",
      label: "Chart Trading",
      defaultRoute: "/trading",
      defaultTitle: "OpenScript Chart Trading",
      tabs: [
        { route: "/trading", label: "OpenScript Charts" },
        { route: "/scalping", label: "Keyboard Scalping" },
        { route: "/optionchain", label: "Live Option Chain" },
        { route: "/historify/charts", label: "Historify Multi-Pane" },
      ],
    },
    {
      id: "options",
      label: "Options & Vol",
      defaultRoute: "/gex",
      defaultTitle: "Gamma Exposure (GEX)",
      tabs: [
        { route: "/gex", label: "GEX Dashboard" },
        { route: "/strikeprofile", label: "Strike Profile" },
        { route: "/gammadensity", label: "Gamma Density" },
        { route: "/volsurface", label: "3D Vol Surface" },
        { route: "/ivsmile", label: "IV Smile" },
        { route: "/ivchart", label: "IV Chart" },
        { route: "/oitracker", label: "OI Tracker & PCR" },
        { route: "/oirange", label: "OI Range" },
        { route: "/oiprofile", label: "OI Profile" },
        { route: "/maxpain", label: "Max Pain" },
        { route: "/straddle", label: "Straddle Chart" },
        { route: "/straddlepnl", label: "Straddle PnL" },
        { route: "/arbitrage", label: "Futures Arbitrage" },
        { route: "/strategybuilder", label: "Strategy Payoff" },
        { route: "/strategybuilder/portfolio", label: "Payoff Portfolio" },
      ],
    },
    {
      id: "algo",
      label: "Algo · Flow · Python",
      defaultRoute: "/flow",
      defaultTitle: "Flow Visual Builder",
      tabs: [
        { route: "/flow", label: "Flow Visual Builder" },
        { route: "/python", label: "Python Strategy Host" },
        { route: "/strategy", label: "Multi-Leg RMS" },
        { route: "/chartink", label: "Chartink Webhooks" },
        { route: "/platforms", label: "Platforms & Webhooks" },
        { route: "/tradingview", label: "TradingView JSON" },
        { route: "/gocharting", label: "GoCharting JSON" },
        { route: "/agent", label: "OpenAlgo AI Agent" },
      ],
    },
    {
      id: "portfolio",
      label: "Historify · Sandbox",
      defaultRoute: "/historify",
      defaultTitle: "Historify DuckDB Vault",
      tabs: [
        { route: "/historify", label: "Historify Vault" },
        { route: "/historify/charts", label: "Historify Charts" },
        { route: "/portfolio-backtester", label: "Portfolio Backtester" },
        { route: "/sip-backtester", label: "SIP Backtester" },
        { route: "/portfolio-analyzer", label: "Portfolio Analyzer" },
        { route: "/sector-rotation", label: "Sector RRG" },
        { route: "/sandbox", label: "1Cr Sandbox" },
        { route: "/sandbox/mypnl", label: "Sandbox PnL" },
        { route: "/sandbox/calculator", label: "Calculator" },
        { route: "/sandbox/commissions", label: "Commissions" },
        { route: "/analyzer", label: "Analyzer Logs" },
      ],
    },
    {
      id: "ops",
      label: "Brokers · Books · Ops",
      defaultRoute: "/dashboard",
      defaultTitle: "OpenAlgo Dashboard",
      tabs: [
        { route: "/dashboard", label: "Dashboard" },
        { route: "/broker", label: "39 Brokers" },
        { route: "/setup", label: "Account Setup" },
        { route: "/login", label: "Operator Sign-In" },
        { route: "/broker/config", label: "Broker API Config" },
        { route: "/master-contract", label: "Master Contract" },
        { route: "/apikey", label: "API Key" },
        { route: "/positions", label: "Positions" },
        { route: "/orderbook", label: "OrderBook" },
        { route: "/tradebook", label: "TradeBook" },
        { route: "/holdings", label: "Holdings" },
        { route: "/action-center", label: "Action Center" },
        { route: "/pnl-tracker", label: "PnL Tracker" },
        { route: "/alerts", label: "Alerts" },
        { route: "/telegram", label: "Telegram" },
        { route: "/whatsapp", label: "WhatsApp" },
        { route: "/admin", label: "Admin" },
        { route: "/logs", label: "Logs" },
        { route: "/health", label: "Health" },
        { route: "/playground", label: "API Playground" },
        { route: "/websocket/test", label: "WS Feed Tester" },
        { route: "/profile", label: "Profile" },
      ],
    },
  ];

function inferSuiteFromRoute(route: string): SuiteMode {
  for (const s of SUITE_DEFINITIONS) {
    if (s.tabs.some((t) => t.route === route)) return s.id;
  }
  if (route.startsWith("/sandbox") || route.startsWith("/historify") || route.includes("backtester") || route.includes("portfolio")) {
    return "portfolio";
  }
  if (route.startsWith("/strategy") || route.startsWith("/flow") || route.startsWith("/python") || route.startsWith("/agent")) {
    return "algo";
  }
  if (route.startsWith("/admin") || route.startsWith("/logs") || route.startsWith("/telegram")) {
    return "ops";
  }
  return "ops";
}

const WHITE_ORANGE_CHART_THEME = {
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

function readInitialSuiteState(): { suite: SuiteMode; route: string; title: string } {
  const params = new URLSearchParams(window.location.search);
  const s = params.get("suite") as SuiteMode | null;
  const oa = params.get("oa");
  const validIds: SuiteMode[] = ["workstation", "backtest_report", "charts", "options", "algo", "portfolio", "ops"];
  const suite: SuiteMode = s && validIds.includes(s) ? s : oa ? inferSuiteFromRoute(oa) : "workstation";
  const def = SUITE_DEFINITIONS.find((d) => d.id === suite) || SUITE_DEFINITIONS[0];
  const matchedTab = oa ? SUITE_DEFINITIONS.flatMap((d) => d.tabs).find((t) => t.route === oa) : undefined;
  return {
    suite,
    route: oa || def.defaultRoute,
    title: matchedTab?.label || def.defaultTitle,
  };
}

function OrbitalGlobeEmptyState({ onAddChart }: { onAddChart: () => void }) {
  const updatePointer = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    event.currentTarget.style.setProperty("--pointer-x", `${(x * 100).toFixed(1)}%`);
    event.currentTarget.style.setProperty("--pointer-y", `${(y * 100).toFixed(1)}%`);
    event.currentTarget.style.setProperty("--tilt-x", `${((x - 0.5) * 14).toFixed(2)}deg`);
    event.currentTarget.style.setProperty("--tilt-y", `${((0.5 - y) * 10).toFixed(2)}deg`);
    event.currentTarget.style.setProperty("--glow-x", `${((x - 0.5) * 18).toFixed(1)}px`);
    event.currentTarget.style.setProperty("--glow-y", `${((y - 0.5) * 14).toFixed(1)}px`);
  };

  const resetPointer = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.style.setProperty("--pointer-x", "50%");
    event.currentTarget.style.setProperty("--pointer-y", "44%");
    event.currentTarget.style.setProperty("--tilt-x", "0deg");
    event.currentTarget.style.setProperty("--tilt-y", "0deg");
    event.currentTarget.style.setProperty("--glow-x", "0px");
    event.currentTarget.style.setProperty("--glow-y", "0px");
  };

  return (
    <div className="imt-orbital-empty" onPointerMove={updatePointer} onPointerLeave={resetPointer}>
      <style>{`
        .imt-orbital-empty { --pointer-x:50%; --pointer-y:44%; --tilt-x:0deg; --tilt-y:0deg; --glow-x:0px; --glow-y:0px; position:relative; flex:1; min-height:330px; display:grid; place-items:center; overflow:hidden; border-radius:12px; background:radial-gradient(320px circle at var(--pointer-x) var(--pointer-y),rgba(249,115,22,.11),transparent 74%),radial-gradient(ellipse at 50% 48%,#FFF4E7 0,#FFFCF8 47%,#FFFFFF 100%); }
        .imt-orbital-empty::before { position:absolute; inset:0; content:""; pointer-events:none; background-image:radial-gradient(rgba(185,132,89,.24) .7px,transparent .7px); background-size:22px 22px; opacity:.34; mask-image:radial-gradient(ellipse at center,#000,transparent 76%); }
        .imt-orbital-content { position:relative; z-index:1; width:min(620px,100%); display:grid; justify-items:center; gap:6px; padding:12px 18px 20px; text-align:center; }
        .imt-orbital-scene { position:relative; width:min(440px,84vw); height:290px; perspective:900px; perspective-origin:50% 48%; transform-style:preserve-3d; }
        .imt-orbital-glow { position:absolute; inset:10% 16%; border-radius:50%; background:radial-gradient(ellipse,rgba(249,115,22,.16),rgba(249,115,22,.035) 48%,transparent 72%); filter:blur(17px); transform:translate3d(var(--glow-x),var(--glow-y),-5px); transition:transform .22s ease-out; }
        .imt-orbital-sphere { position:absolute; top:50%; left:50%; width:190px; height:190px; border:1px solid rgba(194,65,12,.28); border-radius:50%; background:radial-gradient(circle at 34% 27%,#FFFFFF 0 5%,#FFF4E8 16%,#F9D4AF 42%,#EBA267 68%,#FFF1E1 100%); box-shadow:inset -20px -13px 30px rgba(124,45,18,.15),inset 12px 9px 22px rgba(255,255,255,.96),0 20px 40px rgba(124,45,18,.15),0 0 52px rgba(249,115,22,.12); transform:translate(-50%,-50%) rotateX(calc(14deg + var(--tilt-y))) rotateY(calc(-22deg + var(--tilt-x))); transform-style:preserve-3d; transition:transform .22s ease-out; animation:imt-orbital-float 7s ease-in-out infinite; }
        .imt-orbital-sphere::before { position:absolute; inset:12px 0; border:1px solid rgba(154,52,18,.2); border-radius:50%; content:""; transform:rotateY(64deg); }
        .imt-orbital-sphere::after { position:absolute; inset:0; border-radius:50%; background:repeating-linear-gradient(0deg,transparent 0 23px,rgba(154,52,18,.12) 24px 25px,transparent 26px 39px); content:""; mask-image:radial-gradient(ellipse at center,transparent 34%,#000 37% 63%,transparent 66%); }
        .imt-orbital-longitude { position:absolute; inset:0 35px; border:1px solid rgba(154,52,18,.18); border-radius:50%; transform:rotateY(62deg); }
        .imt-orbital-ring { position:absolute; top:103px; left:50%; width:min(395px,88vw); height:94px; border:1px solid rgba(234,88,12,.47); border-radius:50%; box-shadow:0 0 14px rgba(234,88,12,.08); transform:translateX(-50%) rotateX(68deg) rotateZ(-22deg); transform-style:preserve-3d; animation:imt-orbital-turn 20s linear infinite; }
        .imt-orbital-ring.ring-b { top:115px; width:min(330px,76vw); height:115px; border-color:rgba(5,150,105,.34); transform:translateX(-50%) rotateX(76deg) rotateZ(29deg); animation-duration:28s; animation-direction:reverse; }
        .imt-orbital-node { position:absolute; width:12px; height:12px; border:2px solid #FFFFFF; border-radius:50%; background:#F97316; box-shadow:0 0 0 4px rgba(249,115,22,.14),0 0 16px rgba(234,88,12,.42); }
        .imt-orbital-node.node-a { top:117px; left:8%; }
        .imt-orbital-node.node-b { top:65px; right:9%; background:#059669; box-shadow:0 0 0 4px rgba(5,150,105,.13),0 0 16px rgba(5,150,105,.36); }
        .imt-orbital-node.node-c { bottom:38px; left:27%; width:8px; height:8px; }
        .imt-orbital-tag { position:absolute; z-index:2; padding:5px 8px; border:1px solid #F0DFCE; border-radius:7px; background:rgba(255,255,255,.92); box-shadow:0 5px 12px rgba(80,42,12,.08); color:#7C2D12; font:10px ui-monospace,SFMono-Regular,Menlo,monospace; white-space:nowrap; }
        .imt-orbital-tag.tag-nse { top:24px; left:8%; transform:rotate(-4deg); }
        .imt-orbital-tag.tag-bse { right:7%; bottom:34px; color:#047857; transform:rotate(4deg); }
        .imt-orbital-star { position:absolute; width:4px; height:4px; border-radius:50%; background:#F97316; box-shadow:0 0 10px #FB923C; animation:imt-orbital-twinkle 2.8s ease-in-out infinite alternate; }
        .imt-orbital-star.star-a { top:48px; left:33%; }
        .imt-orbital-star.star-b { top:205px; right:25%; animation-delay:.8s; }
        .imt-orbital-star.star-c { top:78px; right:28%; animation-delay:1.3s; }
        .imt-orbital-empty h2 { margin:0; color:#111114; font-size:18px; font-weight:750; letter-spacing:-.025em; }
        .imt-orbital-caption { color:#78716C; font-size:12px; }
        .imt-orbital-empty .btn { margin-top:7px; }
        @keyframes imt-orbital-float { 0%,100% { translate:0 0; } 50% { translate:0 -6px; } }
        @keyframes imt-orbital-turn { to { transform:translateX(-50%) rotateX(68deg) rotateZ(338deg); } }
        @keyframes imt-orbital-twinkle { from { opacity:.32; scale:.8; } to { opacity:.95; scale:1.25; } }
        @media (max-width:600px) { .imt-orbital-empty { min-height:300px; } .imt-orbital-scene { height:245px; } .imt-orbital-sphere { width:158px; height:158px; } .imt-orbital-ring { top:88px; height:78px; } .imt-orbital-ring.ring-b { top:97px; height:94px; } .imt-orbital-tag { font-size:9px; } }
        @media (prefers-reduced-motion:reduce) { .imt-orbital-empty *, .imt-orbital-empty *::before, .imt-orbital-empty *::after { animation-duration:.01ms !important; animation-iteration-count:1 !important; transition:none !important; } }
      `}</style>
      <div className="imt-orbital-content">
        <div className="imt-orbital-scene" aria-hidden="true">
          <div className="imt-orbital-glow" />
          <div className="imt-orbital-sphere"><div className="imt-orbital-longitude" /></div>
          <div className="imt-orbital-ring" /><div className="imt-orbital-ring ring-b" />
          <i className="imt-orbital-node node-a" /><i className="imt-orbital-node node-b" /><i className="imt-orbital-node node-c" />
          <i className="imt-orbital-star star-a" /><i className="imt-orbital-star star-b" /><i className="imt-orbital-star star-c" />
          <span className="imt-orbital-tag tag-nse">NSE · MARKET GRID</span><span className="imt-orbital-tag tag-bse">BSE · DATA ORBIT</span>
        </div>
        <h2>Market canvas, ready when you are</h2>
        <div className="imt-orbital-caption">Choose a symbol above to open its chart, or add a chart here</div>
        <button className="btn btn-primary" onClick={onAddChart}><Plus size={14} /> Add chart</button>
      </div>
    </div>
  );
}

export function UnifiedWorkstation({ onSignOut }: { onSignOut?: () => void }) {
  const initialSuite = readInitialSuiteState();
  const [suite, setSuite] = useState<SuiteMode>(initialSuite.suite);
  const [openPanels, setOpenPanels] = useState<DockPanel[]>(
    []
  );
  const [expandedPanel, setExpandedPanel] = useState<DockPanel | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [favoritesEditorOpen, setFavoritesEditorOpen] = useState(false);
  const [favoriteDraft, setFavoriteDraft] = useState("");
  const [favoriteSymbols, setFavoriteSymbols] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("imt-topbar-favorites") || "null");
      if (Array.isArray(saved)) return [...new Set(saved.map((value) => String(value).trim().toUpperCase()).filter(Boolean))];
    } catch { /* use the starter symbols */ }
    return DEMO_WATCHLIST.map((item) => item.symbol);
  });
  const [btViewMode, setBtViewMode] = useState<"BUILDER" | "RESULTS">("BUILDER");
  const [dataSource, setDataSource] = useState<"VAULT" | "OPENALGO_LIVE" | "DEMO">("VAULT");
  const [symbol, setSymbol] = useState("NIFTY");
  const [chartOpen, setChartOpen] = useState(false);
  const [selectedOptionContract, setSelectedOptionContract] = useState<OptionContractTarget | null>(null);
  const [chainFocus, setChainFocus] = useState<{
    mode?: "LIVE" | "HISTORICAL";
    underlying?: string;
    expiry?: string;
    atIst?: string;
    highlightStrike?: number;
  } | null>(null);
  const selectSpotSymbol = (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setSelectedOptionContract(null);
    setSymbol(clean);
    setChartOpen(true);
  };
  const [searchQ, setSearchQ] = useState("");
  const [searchHits, setSearchHits] = useState<Array<{ symbol: string; segment: string }>>([]);
  const [timeframe, setTimeframe] = useState("5m");
  const [historySpan, setHistorySpan] = useState<HistorySpan>("ALL");
  const [indicator, setIndicator] = useState<IndicatorChoice>("none");
  const [allCandles, setAllCandles] = useState<CandleBar[]>(() => generateDemoCandles("NIFTY").candles);
  const [indValues, setIndValues] = useState<Array<number | null>>([]);
  const [vaultCoverage, setVaultCoverage] = useState<{ bars: number; min_date?: string; max_date?: string } | null>(null);
  useEffect(() => {
    localStorage.setItem("imt-topbar-favorites", JSON.stringify(favoriteSymbols));
  }, [favoriteSymbols]);
  const [syncingSymbol, setSyncingSymbol] = useState(false);
  const [chartMsg, setChartMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [replaying, setReplaying] = useState(false);

  const [oaStatus, setOaStatus] = useState<OpenAlgoStatus | null>(null);
  const [brokerProfiles, setBrokerProfiles] = useState<BrokerProfile[]>([]);
  const [execStatus, setExecStatus] = useState<ExecutionStatus | null>(null);
  const [vaultGb, setVaultGb] = useState("6.18");
  const [orderPrefill, setOrderPrefill] = useState<{ symbol: string; exchange: string; action: "BUY" | "SELL" } | null>(null);
  const [oaWorkspaceRoute, setOaWorkspaceRoute] = useState<string>(initialSuite.route);
  const [oaWorkspaceTitle, setOaWorkspaceTitle] = useState<string>(initialSuite.title);
  const [oaFullCanvas, setOaFullCanvas] = useState<boolean>(false);

  // Backtest & Strategy state
  const [activeBtTab, setActiveBtTab] = useState<"OVERVIEW" | "PARAMETERS" | "CHARGES" | "LEDGER">("OVERVIEW");
  const [btMsg, setBtMsg] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<BacktestRunResponse | null>(null);
  const [btSummary, setBtSummary] = useState({
    run_id: DEMO_BACKTEST.run_id,
    total_trades: DEMO_BACKTEST.metrics.total_trades,
    win_rate_pct: DEMO_BACKTEST.metrics.win_rate_pct,
    net_inr: formatINR(DEMO_BACKTEST.metrics.net_paise),
    charges_inr: formatINR(DEMO_BACKTEST.metrics.total_charges_paise),
    profit_factor: DEMO_BACKTEST.metrics.profit_factor,
    max_dd_inr: formatINR(DEMO_BACKTEST.metrics.max_drawdown_paise),
  });
  const [trades, setTrades] = useState(DEMO_BACKTEST.trades);

  const [aiPrompt, setAiPrompt] = useState("");
  const [aiJobs, setAiJobs] = useState<Array<{ id: string; prompt: string; status: string; run_id: string | null; summary_md: string | null }>>([]);

  const refreshOaStatus = () => {
    oaApi.status().then(setOaStatus).catch(() => { });
  };
  const refreshExecStatus = () => {
    execApi.status().then(setExecStatus).catch(() => { });
  };
  const refreshBrokerProfiles = () => {
    apiFetch<{ brokers: BrokerProfile[] }>("/brokers").then((r) => setBrokerProfiles(r.brokers)).catch(() => { });
  };
  const refreshVaultCoverage = () => {
    apiFetch<{ total_bytes: number }>("/downloads/vault/coverage")
      .then((c) => {
        if (c.total_bytes > 0) setVaultGb((c.total_bytes / 1024 ** 3).toFixed(2));
      })
      .catch(() => { });
  };

  useEffect(() => {
    refreshOaStatus();
    refreshExecStatus();
    refreshBrokerProfiles();
    refreshVaultCoverage();
    apiFetch<{ jobs: typeof aiJobs }>("/ai/jobs").then((r) => setAiJobs(r.jobs)).catch(() => { });
    apiFetch<{ runs: Array<{ id: string }> }>("/backtests")
      .then((r) => {
        if (r.runs?.length) {
          return apiFetch<BacktestRunResponse>(`/backtests/${r.runs[0].id}`).then(applyBacktestDetail);
        }
        return undefined;
      })
      .catch(() => { });
  }, []);

  // Fetch full historical + synced candles whenever symbol/timeframe/span/indicator/source changes
  useEffect(() => {
    setReplayIdx(null);
    setReplaying(false);
    if (dataSource === "DEMO") {
      const demo = generateDemoCandles(symbol);
      setAllCandles(demo.candles);
      setIndValues(indicator === "none" ? [] : demo.vwap);
      setVaultCoverage({ bars: demo.candles.length, min_date: "DEMO", max_date: "DEMO" });
      return;
    }

    const limit =
      historySpan === "1M"
        ? 2500
        : historySpan === "3M"
          ? 7500
          : historySpan === "1Y"
            ? 25000
            : timeframe === "1m"
              ? 40000
              : 120000;

    let cancelled = false;
    const req = selectedOptionContract
      ? optionMarketApi.optionCandles({
        underlying: selectedOptionContract.underlying,
        expiry: selectedOptionContract.expiry,
        strike: selectedOptionContract.strike,
        option_type: selectedOptionContract.option_type,
        timeframe,
        indicators: indicator,
        limit: timeframe === "1m" ? 8000 : 12000,
      })
      : apiFetch<{
        candles: CandleBar[];
        indicators: Record<string, Array<number | null>>;
        coverage?: { timeframes?: Record<string, { rows: number; min_date_ist: string; max_date_ist: string }> };
      }>(
        `/market/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&indicators=${encodeURIComponent(indicator)}&limit=${limit}`
      );

    req
      .then((res) => {
        if (cancelled) return;
        if (res.candles?.length) {
          setAllCandles(res.candles);
          setIndValues(indicator === "none" ? [] : res.indicators?.[indicator] || []);
          const firstBarIso = res.candles[0]?.time
            ? new Date(res.candles[0].time * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
            : undefined;
          const lastBarIso = res.candles[res.candles.length - 1]?.time
            ? new Date(res.candles[res.candles.length - 1].time * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
            : undefined;
          setVaultCoverage({
            bars: res.candles.length,
            min_date: firstBarIso,
            max_date: lastBarIso,
          });
          setChartMsg(null);
        } else {
          setAllCandles([]);
          setIndValues([]);
          setVaultCoverage({ bars: 0 });
          setChartMsg(
            selectedOptionContract
              ? `No Vault bars for ${selectedOptionContract.underlying} ${selectedOptionContract.expiry} ${selectedOptionContract.strike} ${selectedOptionContract.option_type} (${timeframe}).`
              : `No local bars for ${symbol} (${timeframe}) yet — click Sync Latest to fetch from Upstox.`
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (selectedOptionContract) {
          setAllCandles([]);
          setIndValues([]);
          setVaultCoverage({ bars: 0 });
          setChartMsg(`Option contract ${selectedOptionContract.underlying} ${selectedOptionContract.expiry} ${selectedOptionContract.strike} ${selectedOptionContract.option_type} not found in Vault.`);
          return;
        }
        const demo = generateDemoCandles(symbol);
        setAllCandles(demo.candles);
        setIndValues(indicator === "none" ? [] : demo.vwap);
        setVaultCoverage({ bars: demo.candles.length, min_date: "DEMO", max_date: "DEMO" });
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, selectedOptionContract, timeframe, historySpan, indicator, dataSource, reloadTick]);

  async function syncActiveSymbol() {
    setSyncingSymbol(true);
    setChartMsg(null);
    const upper = symbol.toUpperCase();
    const isIdx = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"].includes(upper);
    try {
      const res = await syncApi.syncSymbol({
        symbol: upper,
        asset_class: isIdx ? "INDEX" : "EQ",
        exchange: upper === "SENSEX" ? "BSE" : "NSE",
        include_daily: true,
        include_intraday_1m: true,
        include_live_today: true,
      });
      const item = res.synced?.[0];
      setChartMsg(
        `Synced ${upper}: +${item?.rows_merged ?? 0} Parquet rows merged cleanly into Vault.`
      );
      refreshVaultCoverage();
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setChartMsg(e instanceof Error ? e.message : `Failed to sync ${upper} from Upstox`);
    } finally {
      setSyncingSymbol(false);
    }
  }

  // Live OpenAlgo broker tick polling when OPENALGO_LIVE feed selected
  useEffect(() => {
    if (dataSource !== "OPENALGO_LIVE" || !oaStatus?.broker_connected) return;
    const exch = symbol === "NIFTY" || symbol === "BANKNIFTY" ? "NSE_INDEX" : symbol === "SENSEX" ? "BSE_INDEX" : "NSE";
    const timer = setInterval(() => {
      oaApi
        .read<{ status: string; data?: { ltp?: number } }>("quotes", { symbol, exchange: exch })
        .then((q) => {
          const ltp = q.data?.ltp;
          if (!ltp) return;
          setAllCandles((prev) => {
            if (!prev.length) return prev;
            const last = prev[prev.length - 1];
            const updated = {
              ...last,
              close: ltp,
              high: Math.max(last.high, ltp),
              low: Math.min(last.low, ltp),
            };
            return [...prev.slice(0, -1), updated];
          });
        })
        .catch(() => { });
    }, 1500);
    return () => clearInterval(timer);
  }, [dataSource, oaStatus?.broker_connected, symbol]);

  // Bar-by-bar replay playback
  useEffect(() => {
    if (!replaying) return;
    const t = setInterval(() => {
      setReplayIdx((curr) => {
        const next = (curr ?? Math.min(60, allCandles.length)) + 1;
        if (next >= allCandles.length) {
          setReplaying(false);
          return null;
        }
        return next;
      });
    }, 240);
    return () => clearInterval(t);
  }, [replaying, allCandles.length]);

  useEffect(() => {
    if (searchQ.trim().length < 2) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<{ symbols: Array<{ symbol: string; segment: string }> }>(`/market/search?q=${encodeURIComponent(searchQ)}`)
        .then((r) => setSearchHits(r.symbols || []))
        .catch(() => { });
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQ]);

  function applyBacktestDetail(detail: BacktestRunResponse) {
    setLatestRun(detail);
    setBtSummary({
      run_id: detail.run_id || detail.id || "Vault",
      total_trades: detail.metrics.total_trades,
      win_rate_pct: detail.metrics.win_rate_pct,
      net_inr: formatINR(detail.metrics.net_paise),
      charges_inr: formatINR(detail.metrics.total_charges_paise),
      profit_factor: detail.metrics.profit_factor,
      max_dd_inr: formatINR(detail.metrics.max_drawdown_paise),
    });
    setTrades(
      detail.trades.slice(0, 20).map((t) => ({
        leg_id: t.leg_id,
        side: t.side,
        option_type: t.option_type,
        strike: Math.round(t.strike_paise / 100),
        entry: t.entry_paise / 100,
        exit: t.exit_paise / 100,
        qty: t.qty,
        net: t.net_paise / 100,
        reason: t.exit_reason,
      }))
    );
  }

  async function switchUnifiedExecMode(nextMode: UnifiedExecutionMode) {
    try {
      const updated = await execApi.setMode({ mode: nextMode });
      setExecStatus(updated);
      refreshOaStatus();
    } catch (e: unknown) {
      setBtMsg(e instanceof Error ? e.message : "Failed to switch execution mode");
    }
  }

  async function deployStrategyLive(deployPayload?: Record<string, unknown>) {
    ensureOpen("orders");
    const legsList = (deployPayload?.legs as Array<Record<string, unknown>> | undefined) || [];
    const targetSym = String(deployPayload?.underlying || symbol);
    const totalQty = legsList.reduce((acc, l) => acc + Number(l.quantity || 75), 0) || 75;
    try {
      const res = await execApi.order({
        action: "optionsmultiorder",
        symbol: targetSym === "BANKNIFTY" || targetSym === "SENSEX" ? targetSym : "NIFTY",
        exchange: targetSym === "SENSEX" ? "BSE_INDEX" : "NSE_INDEX",
        side: (legsList[0]?.action as "BUY" | "SELL") || "SELL",
        quantity: totalQty,
        product: "MIS",
        order_type: "MARKET",
        price: 0,
        trigger_price: 0,
        strategy: String(deployPayload?.strategy || "IndianMT_Strategy"),
        payload: deployPayload || {},
      });
      setBtMsg(`Unified Deploy (${execStatus?.mode || "PAPER"}): ${JSON.stringify(res)}`);
      refreshExecStatus();
    } catch (e: unknown) {
      setBtMsg(e instanceof Error ? e.message : "Connect Upstox / OpenAlgo API Key or lower Risk Lots in Order Ticket!");
    }
  }

  async function triggerGlobalKillSwitch() {
    await execApi.killSwitch().catch(() => { });
    refreshExecStatus();
    refreshOaStatus();
    setBtMsg("Global Kill Switch Armed across Base Firewall + OpenAlgo (all orders halted & cancelall forwarded).");
  }

  const syncUrlSuite = (nextSuite: SuiteMode, nextRoute: string) => {
    const url = new URL(window.location.href);
    if (nextSuite === "workstation" || nextSuite === "backtest_report") {
      if (nextSuite === "backtest_report") url.searchParams.set("suite", "backtest_report");
      else url.searchParams.delete("suite");
      url.searchParams.delete("oa");
    } else {
      url.searchParams.set("suite", nextSuite);
      url.searchParams.set("oa", nextRoute);
    }
    window.history.replaceState(null, "", url.toString());
  };

  const selectSuite = (nextSuite: SuiteMode) => {
    setSuite(nextSuite);
    setOaFullCanvas(false);
    setExpandedPanel(null);
    if (nextSuite === "workstation") {
      syncUrlSuite("workstation", oaWorkspaceRoute);
      setOpenPanels((curr) => (curr.length === 0 ? ["backtest"] : [curr[0]]));
      return;
    }
    if (nextSuite === "backtest_report") {
      syncUrlSuite("backtest_report", "/dashboard");
      setOpenPanels([]);
      return;
    }
    const def = SUITE_DEFINITIONS.find((d) => d.id === nextSuite);
    if (def) {
      setOaWorkspaceRoute(def.defaultRoute);
      setOaWorkspaceTitle(def.defaultTitle);
      syncUrlSuite(nextSuite, def.defaultRoute);
    }
    // Give clean edge-to-edge workspace to OpenAlgo modules without stacked clutter
    setOpenPanels([]);
  };

  // Single-active focused right panel so drawers never stack clumsily on top of each other
  const togglePanel = (p: DockPanel) => {
    setExpandedPanel(null);
    setOaFullCanvas(false);
    setOpenPanels((curr) => (curr.includes(p) ? [] : [p]));
  };
  const ensureOpen = (p: DockPanel) => {
    setExpandedPanel(null);
    setOaFullCanvas(false);
    setOpenPanels([p]);
  };
  const openOaModule = (route: string, title?: string) => {
    const targetSuite = inferSuiteFromRoute(route);
    setSuite(targetSuite);
    setOaWorkspaceRoute(route);
    setOaWorkspaceTitle(title || route);
    setOaFullCanvas(false);
    syncUrlSuite(targetSuite, route);
    setOpenPanels([]);
  };

  const activeSuiteDef = SUITE_DEFINITIONS.find((d) => d.id === suite) || SUITE_DEFINITIONS[0];

  const visibleCandles = replayIdx !== null ? allCandles.slice(0, replayIdx) : allCandles;
  const visibleInd = replayIdx !== null ? indValues.slice(0, replayIdx) : indValues;
  const lastBar = visibleCandles[visibleCandles.length - 1];
  const prevBar = visibleCandles[Math.max(0, visibleCandles.length - 2)];
  const pctChg = lastBar && prevBar && prevBar.close > 0 ? ((lastBar.close - prevBar.close) / prevBar.close) * 100 : 0;

  const dockItems: Array<{ key: DockPanel; label: string; icon: typeof KeyRound }> = [
    { key: "watchlists", label: "Watchlists & Sync", icon: BookmarkPlus },
    { key: "orders", label: "Orders & Books", icon: Send },
    { key: "chain", label: "Option Chain", icon: Layers },
    { key: "backtest", label: "Strategy & Backtest", icon: BarChart3 },
    { key: "surface3d", label: "3D Surface", icon: Box },
    { key: "brokers", label: "Brokers & Vault", icon: KeyRound },
    { key: "suite", label: "OpenAlgo Groups", icon: Grid },
    ...(suite === "workstation"
      ? [{ key: "oaworkspace" as DockPanel, label: "OA Split Compare", icon: Maximize2 }]
      : []),
    { key: "copilot", label: "AI MCP", icon: Bot },
  ];

  return (
    <div
      style={{
        height: "100vh",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        background:
          "radial-gradient(ellipse 70% 40% at 50% 0%, rgba(249,115,22,0.08), transparent 70%), #FFFBF6",
        color: "#111114",
      }}
    >
      {/* TOP WHITE + ORANGE MINIMALIST COMMAND BAR */}
      <style>{`
        .imt-command-bar { display:grid; grid-template-columns:auto minmax(300px,1fr) auto; align-items:center; gap:18px; }
        .imt-header-left,.imt-header-center,.imt-header-actions { min-width:0; display:flex; align-items:center; gap:9px; }
        .imt-header-center { justify-content:center; flex-wrap:wrap; }
        .imt-header-actions { justify-content:flex-end; flex-wrap:wrap; }
        .imt-symbol-list { display:flex; align-items:center; gap:5px; flex-wrap:nowrap; overflow-x:auto; max-width:min(46vw,760px); scrollbar-width:thin; }
        .tools-launch-button { position:relative; isolation:isolate; display:inline-flex; align-items:center; gap:8px; padding:7px 12px; border:1px solid #E7C3A7; border-radius:11px; background:linear-gradient(145deg,#FFFFFF 8%,#FFF4E8 54%,#FDE5CE); color:#7C2D12; font-weight:750; box-shadow:0 4px 0 #E8B58D,0 7px 14px rgba(154,52,18,.14),inset 0 1px 0 white; cursor:pointer; transition:transform .16s ease,box-shadow .16s ease,filter .16s ease; }
        .tools-launch-button:hover { transform:translateY(-2px); filter:saturate(1.12); box-shadow:0 6px 0 #E8B58D,0 12px 22px rgba(154,52,18,.2),inset 0 1px 0 white; }
        .tools-launch-button:active { transform:translateY(2px); box-shadow:0 1px 0 #E8B58D,0 3px 7px rgba(154,52,18,.16),inset 0 1px 0 white; }
        .tools-launch-glyph { width:24px;height:24px;display:grid;place-items:center;border-radius:8px;color:white;background:linear-gradient(145deg,#FB923C,#EA580C 58%,#9A3412);box-shadow:inset 0 1px 2px rgba(255,255,255,.6),0 3px 7px rgba(154,52,18,.3);transform:rotate(-5deg); }
        @media (max-width:1450px) { .imt-command-bar { grid-template-columns:auto minmax(250px,1fr); } .imt-header-actions { grid-column:1 / -1; justify-content:flex-end; padding-top:8px;border-top:1px solid #F4EDE4; } .imt-symbol-list { max-width:58vw; } }
        @media (max-width:820px) { .imt-command-bar { grid-template-columns:1fr; gap:9px; } .imt-header-left,.imt-header-center,.imt-header-actions { grid-column:1; justify-content:flex-start; } .imt-header-center { flex-wrap:nowrap; overflow-x:auto; } .imt-symbol-list { max-width:calc(100vw - 40px); } .imt-header-actions { padding-top:8px; } }
        @keyframes imt-tools-overlay-in { from { opacity:0; } to { opacity:1; } }
        @keyframes imt-tools-drawer-in { from { transform:translateX(-24px); opacity:.7; } to { transform:translateX(0); opacity:1; } }
      `}</style>
      <header className="imt-command-bar" style={{ margin: "10px 14px 0", padding: "8px 14px", borderRadius: 12, background: "#FFFFFF", border: "1px solid #EFE3D4", boxShadow: "0 8px 24px rgba(180, 83, 9, 0.05)", zIndex: 20 }}>
        <div className="imt-header-left">
          <button className="tools-launch-button" onClick={() => setToolsOpen(true)} title="Open workspace tools" aria-label="Open tools menu">
            <span className="tools-launch-glyph"><Layers size={15} strokeWidth={2.4} /></span>Tools
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}>
            <span className="mono" style={{ padding: "4px 8px", borderRadius: 8, background: "linear-gradient(135deg, #F97316, #EA580C)", color: "#FFFFFF", fontWeight: 800, fontSize: 12 }}>IMT</span>
            <strong style={{ fontSize: 14, letterSpacing: "-0.02em", color: "#111114" }}>Indian MT</strong>
          </div>
        </div>

        <div className="imt-header-center">
          <div style={{ position: "relative", flex: "0 1 245px", minWidth: 170 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", borderRadius: 9, padding: "6px 9px" }}>
              <Search size={14} color="#6B7280" />
              <input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && searchQ.trim()) { selectSpotSymbol(searchQ); setSearchQ(""); setSearchHits([]); } }} placeholder="Find stock / index" aria-label="Find stock or index" style={{ border: "none", background: "transparent", outline: "none", fontSize: 12, color: "#111114", width: "100%" }} />
            </div>
            {searchHits.length > 0 && <div style={{ position: "absolute", top: 38, left: 0, width: 260, background: "#FFFFFF", border: "1px solid #F97316", borderRadius: 9, boxShadow: "0 12px 28px rgba(0,0,0,0.12)", zIndex: 50, maxHeight: 220, overflowY: "auto" }}>
              {searchHits.map((h) => <button key={h.symbol + h.segment} onClick={() => { selectSpotSymbol(h.symbol); setSearchQ(""); setSearchHits([]); }} style={{ width: "100%", textAlign: "left", padding: "7px 10px", border: "none", borderBottom: "1px solid #F4EDE4", background: "#FFFFFF", cursor: "pointer", display: "flex", justifyContent: "space-between", fontSize: 12, color: "#111114" }}><strong>{h.symbol}</strong><span className="mono" style={{ fontSize: 10.5, color: "#EA580C" }}>{h.segment}</span></button>)}
            </div>}
          </div>

          <div className="imt-symbol-list" aria-label="Favorite symbols">
            {favoriteSymbols.map((favorite) => <span key={favorite} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
              <button onClick={() => selectSpotSymbol(favorite)} className="mono" style={{ padding: "6px 10px", borderRadius: 8, border: !selectedOptionContract && symbol === favorite ? "1px solid #EA580C" : "1px solid #EFE3D4", background: !selectedOptionContract && symbol === favorite ? "#FFEDD5" : "#FFFFFF", color: !selectedOptionContract && symbol === favorite ? "#9A3412" : "#111114", fontSize: 11, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>{favorite}</button>
              {favoritesEditorOpen && <button aria-label={`Remove ${favorite} from favorites`} onClick={() => setFavoriteSymbols((items) => items.filter((item) => item !== favorite))} style={{ marginLeft: -5, width: 17, height: 17, border: "1px solid #FED7AA", borderRadius: "50%", background: "#FFF7ED", color: "#9A3412", cursor: "pointer", lineHeight: "14px", padding: 0 }}>×</button>}
            </span>)}
          </div>
          <button className="btn" onClick={() => setFavoritesEditorOpen((open) => !open)} title="Edit favorite symbols" aria-label="Edit favorite symbols" style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>{favoritesEditorOpen ? <Check size={13} /> : <Pencil size={13} />}{favoritesEditorOpen ? "Done" : "Edit"}</button>

          {favoritesEditorOpen && <form onSubmit={(e) => { e.preventDefault(); const next = favoriteDraft.trim().toUpperCase(); if (next) setFavoriteSymbols((items) => items.includes(next) ? items : [...items, next]); setFavoriteDraft(""); }} style={{ display: "flex", alignItems: "center", gap: 5, padding: "4px 6px", border: "1px solid #FED7AA", borderRadius: 9, background: "#FFFBF6" }}>
            <input value={favoriteDraft} onChange={(e) => setFavoriteDraft(e.target.value)} placeholder="Add symbol" aria-label="Add favorite symbol" style={{ width: 92, minWidth: 0, border: 0, outline: 0, background: "transparent", fontSize: 11 }} />
            <button type="submit" aria-label="Add favorite" style={{ display: "grid", placeItems: "center", border: 0, borderRadius: 6, width: 24, height: 24, background: "#EA580C", color: "white", cursor: "pointer" }}><Plus size={14} /></button>
          </form>}
        </div>

        <div className="imt-header-actions">
          <select
            className="select mono"
            style={{ fontSize: 11, fontWeight: 600 }}
            value={dataSource}
            onChange={(e) => setDataSource(e.target.value as typeof dataSource)}
            title="Market Data Feed Mode"
          >
            <option value="VAULT">Parquet Vault ({vaultGb} GB)</option>
            <option value="OPENALGO_LIVE">Live OpenAlgo Broker Feed</option>
            <option value="DEMO">Demo Stream</option>
          </select>

          <select
            className="select mono"
            style={{
              fontSize: 11,
              fontWeight: 700,
              borderColor: execStatus?.kill_switch_triggered ? "#DC2626" : execStatus?.mode === "OPENALGO_LIVE" ? "#059669" : "#F97316",
              background: execStatus?.kill_switch_triggered ? "#FEF2F2" : "#FFF7ED",
              color: execStatus?.kill_switch_triggered ? "#991B1B" : "#111114",
            }}
            value={execStatus?.mode || "PAPER"}
            onChange={(e) => switchUnifiedExecMode(e.target.value as UnifiedExecutionMode)}
            title="Unified Execution Mode (Single Risk Firewall)"
          >
            <option value="PAPER">Exec: Local Paper</option>
            <option value="SANDBOX_1CR">Exec: 1Cr Sandbox</option>
            <option value="OPENALGO_LIVE">Exec: Live Broker ({oaStatus?.broker_name?.toUpperCase() || "OpenAlgo"})</option>
            <option value="PYTHON_LIVE">Exec: Direct Python</option>
            <option value="RUST_LIVE">Exec: Rust Live</option>
          </select>

          <button
            className="btn"
            style={{ background: (oaStatus?.broker_connected || brokerProfiles.some((profile) => profile.is_connected)) ? "rgba(5,150,105,0.1)" : "#FFF7ED", borderColor: (oaStatus?.broker_connected || brokerProfiles.some((profile) => profile.is_connected)) ? "#059669" : "#F97316", color: "#111114" }}
            onClick={() => ensureOpen("brokers")}
          >
            <KeyRound size={12} color={(oaStatus?.broker_connected || brokerProfiles.some((profile) => profile.is_connected)) ? "#059669" : "#EA580C"} />
            {oaStatus?.broker_connected ? `${oaStatus.broker_name?.toUpperCase()} Live` : brokerProfiles.some((profile) => profile.is_connected) ? `${brokerProfiles.filter((profile) => profile.is_connected).length} Broker${brokerProfiles.filter((profile) => profile.is_connected).length === 1 ? "" : "s"} Connected` : "Connect Broker"}
          </button>

          <button className="btn btn-primary" onClick={() => ensureOpen("orders")}>
            <Send size={12} /> Trade / Order
          </button>

          <button className="btn btn-danger" onClick={triggerGlobalKillSwitch}>
            <ShieldAlert size={12} /> Kill All
          </button>
          {suite === "workstation" && <button className="btn" onClick={() => ensureOpen("downloader")} title="Download market history"><Download size={12} /> Download Data</button>}
          {onSignOut && <button className="btn" onClick={onSignOut} title="Sign out of Indian MT"><LogOut size={12} /> Sign out</button>}
        </div>

        {/* UNIFIED QUANT OS SUITE RIBBON (ALL 64 OPENALGO + VAULT MODES AS FIRST-CLASS WORKSPACES) */}
        <div
          style={{
            width: "100%",
            display: "none",
            alignItems: "center",
            gap: 6,
            paddingTop: 7,
            marginTop: 2,
            borderTop: "1px solid #F4EDE4",
            overflowX: "auto",
          }}
        >
          <span className="mono" style={{ fontSize: 10, fontWeight: 800, color: "#9A3412", letterSpacing: "0.06em", flexShrink: 0 }}>
            WORKSPACE MODE:
          </span>
          {SUITE_DEFINITIONS.map((s) => {
            const active = suite === s.id;
            return (
              <button
                key={s.id}
                onClick={() => selectSuite(s.id)}
                style={{
                  padding: "4px 11px",
                  borderRadius: 8,
                  border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                  background: active ? "linear-gradient(135deg, #F97316, #EA580C)" : "#FFFBF6",
                  color: active ? "#FFFFFF" : "#111114",
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  boxShadow: active ? "0 4px 12px rgba(234,88,12,0.22)" : "none",
                }}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </header>

      <UnifiedToolsSidebar open={toolsOpen} activeSuite={suite} onClose={() => setToolsOpen(false)}
        onSelectSuite={(id) => selectSuite(id as SuiteMode)} onSelectRoute={(route, title) => openOaModule(route, title)}
        onOpenPanel={(panel) => ensureOpen(panel)} onOpenGemini={() => ensureOpen("copilot")} />

      {/* SINGLE UNIFIED CANVAS + TOOLS DRAWER */}
      <div style={{ flex: 1, minHeight: 0, padding: "10px 14px 6px", display: "flex", gap: 12, position: "relative" }}>
        {/* Main Canvas: Full-Page Backtest Report OR Parquet Vault Chart OR OpenAlgo Suite */}
        {suite === "backtest_report" ? (
          <BacktestReportWorkspace
            runData={latestRun}
            onSelectRunId={(id) => {
              backtestApi
                .getRun(id)
                .then((d) => applyBacktestDetail(d))
                .catch(() => { });
            }}
            onOpenOptionChart={(contract) => {
              setSelectedOptionContract(contract);
              setSymbol(contract.underlying.toUpperCase());
              setChartOpen(true);
              setTimeframe("5m");
              setHistorySpan("ALL");
              selectSuite("workstation");
            }}
            onOpenHistoricalChain={(focus) => {
              setChainFocus({
                mode: "HISTORICAL",
                underlying: focus.underlying,
                expiry: focus.expiry,
                atIst: focus.atIst,
                highlightStrike: focus.highlightStrike,
              });
              setSymbol(focus.underlying.toUpperCase());
              setSelectedOptionContract(null);
              selectSuite("workstation");
              ensureOpen("chain");
            }}
            onBackToBuilder={() => {
              setBtViewMode("BUILDER");
              selectSuite("workstation");
              ensureOpen("backtest");
            }}
          />
        ) : suite !== "workstation" ? (
          <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <OpenAlgoWorkspacePopout
              route={oaWorkspaceRoute}
              title={oaWorkspaceTitle}
              fullCanvas={true}
              tabs={activeSuiteDef.tabs}
              onSelectRoute={(r, t) => openOaModule(r, t)}
              onToggleFullCanvas={() => selectSuite("workstation")}
              onShowAllTools={() => ensureOpen("suite")}
              onBackToWorkstation={() => selectSuite("workstation")}
              onClose={() => selectSuite("workstation")}
            />
          </div>
        ) : !(oaFullCanvas && openPanels.includes("oaworkspace")) && (
          <div
            className="panel"
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              overflowY: "auto",
              padding: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            {chartOpen ? <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 19, fontWeight: 800, color: "#111114" }}>
                  {selectedOptionContract
                    ? `${selectedOptionContract.underlying} ${selectedOptionContract.expiry} ${selectedOptionContract.strike} ${selectedOptionContract.option_type}`
                    : symbol}
                </span>
                {selectedOptionContract && (
                  <button
                    className="btn mono"
                    style={{ padding: "2px 8px", fontSize: 10.5, borderColor: "#EA580C", color: "#9A3412", background: "#FFF7ED" }}
                    onClick={() => selectSpotSymbol(selectedOptionContract.underlying)}
                    title={`Return to ${selectedOptionContract.underlying} Spot Chart`}
                  >
                    ← {selectedOptionContract.underlying} Spot
                  </button>
                )}
                <span className="mono" style={{ fontSize: 15, fontWeight: 700, color: pctChg >= 0 ? "#059669" : "#DC2626" }}>
                  {lastBar ? lastBar.close.toLocaleString("en-IN") : "-"}
                </span>
                <span className="mono" style={{ fontSize: 11, color: "#4B5563" }}>
                  {pctChg >= 0 ? "+" : ""}{pctChg.toFixed(2)}% · {timeframe}
                </span>
                {vaultCoverage && vaultCoverage.bars > 0 && (
                  <span
                    className="mono"
                    style={{
                      padding: "2px 7px",
                      borderRadius: 6,
                      background: "#FFF7ED",
                      border: "1px solid #FED7AA",
                      color: "#9A3412",
                      fontSize: 10.5,
                      fontWeight: 600,
                    }}
                  >
                    {vaultCoverage.min_date || "?"} → {vaultCoverage.max_date || "?"} · {vaultCoverage.bars.toLocaleString("en-IN")} bars
                  </span>
                )}
                {selectedOptionContract?.entry_time_ist && (
                  <span
                    className="mono"
                    style={{
                      padding: "2px 7px",
                      borderRadius: 6,
                      background: "#ECFDF5",
                      border: "1px solid #6EE7B7",
                      color: "#065F46",
                      fontSize: 10.5,
                      fontWeight: 700,
                    }}
                  >
                    In {selectedOptionContract.entry_time_ist.slice(11)} ({selectedOptionContract.entry_price?.toFixed(1) ?? "-"}) → Out{" "}
                    {selectedOptionContract.exit_time_ist?.slice(11) || "-"} ({selectedOptionContract.exit_price?.toFixed(1) ?? "-"})
                  </span>
                )}
              </div>

              <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                {(["1m", "5m", "15m", "1h", "1d"] as const).map((tf) => (
                  <button
                    key={tf}
                    onClick={() => setTimeframe(tf)}
                    className="mono"
                    style={{
                      padding: "4px 8px",
                      borderRadius: 6,
                      border: "1px solid #EFE3D4",
                      background: timeframe === tf ? "#EA580C" : "#FFFFFF",
                      color: timeframe === tf ? "#FFFFFF" : "#111114",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {tf}
                  </button>
                ))}

                <span style={{ width: 1, height: 18, background: "#EFE3D4", margin: "0 2px" }} />

                {(["1M", "3M", "1Y", "ALL"] as const).map((sp) => (
                  <button
                    key={sp}
                    onClick={() => setHistorySpan(sp)}
                    className="mono"
                    title="Historical Vault window on chart"
                    style={{
                      padding: "4px 7px",
                      borderRadius: 6,
                      border: "1px solid #EFE3D4",
                      background: historySpan === sp ? "#111114" : "#FFFBF6",
                      color: historySpan === sp ? "#FFFFFF" : "#4B5563",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {sp === "ALL" ? "ALL VAULT" : sp}
                  </button>
                ))}

                <select
                  className="select mono"
                  style={{ padding: "3px 7px", fontSize: 11 }}
                  value={indicator}
                  onChange={(e) => setIndicator(e.target.value as IndicatorChoice)}
                  title="Optional Chart Indicator Overlay (Default: Off)"
                >
                  <option value="none">Indicator: Off</option>
                  <option value="vwap">VWAP</option>
                  <option value="ema:20">EMA 20</option>
                  <option value="sma:50">SMA 50</option>
                  <option value="rsi:14">RSI 14</option>
                </select>
                {indicator !== "none" && (
                  <button
                    className="btn mono"
                    style={{ padding: "3px 7px", fontSize: 10.5, borderColor: "#FDBA74", color: "#9A3412" }}
                    onClick={() => setIndicator("none")}
                    title="Remove active indicator overlay"
                  >
                    × Clear Ind
                  </button>
                )}

                <button
                  className="btn"
                  style={{ padding: "4px 8px", borderColor: "#EA580C", color: "#9A3412", background: "#FFF7ED" }}
                  onClick={syncActiveSymbol}
                  disabled={syncingSymbol}
                  title="Incrementally update Parquet Vault daily + today intraday bars from Upstox"
                >
                  <RefreshCw size={12} />
                  {syncingSymbol ? "Syncing..." : "Sync Latest"}
                </button>

                <button
                  className="btn"
                  style={{ padding: "4px 8px", borderColor: openPanels[0] === "chain" ? "#EA580C" : "#EFE3D4", background: openPanels[0] === "chain" ? "#FFEDD5" : "#FFFFFF", color: openPanels[0] === "chain" ? "#9A3412" : "#111114" }}
                  onClick={() => {
                    setChainFocus({
                      mode: selectedOptionContract ? "HISTORICAL" : oaStatus?.broker_connected ? "LIVE" : "HISTORICAL",
                      underlying: selectedOptionContract?.underlying || symbol,
                      expiry: selectedOptionContract?.expiry,
                      highlightStrike: selectedOptionContract?.strike,
                    });
                    ensureOpen("chain");
                  }}
                  title="Open Live / Historical Option Chain for current underlying"
                >
                  <Grid size={12} /> Option Chain
                </button>

                <button
                  className="btn"
                  style={{ padding: "4px 8px", borderColor: openPanels[0] === "chain" ? "#EA580C" : "#EFE3D4", background: openPanels[0] === "chain" ? "#FFEDD5" : "#FFFFFF", color: openPanels[0] === "chain" ? "#9A3412" : "#111114" }}
                  onClick={() => {
                    setChainFocus({
                      mode: selectedOptionContract ? "HISTORICAL" : oaStatus?.broker_connected ? "LIVE" : "HISTORICAL",
                      underlying: selectedOptionContract?.underlying || symbol,
                      expiry: selectedOptionContract?.expiry,
                      highlightStrike: selectedOptionContract?.strike,
                    });
                    ensureOpen("chain");
                  }}
                  title="Open Live / Historical Option Chain for current underlying"
                >
                  <Grid size={12} /> Option Chain
                </button>

                <button className="btn" style={{ padding: "4px 8px" }} onClick={() => setReplaying((r) => !r)}>
                  {replaying ? <Pause size={12} /> : <Play size={12} />} Replay
                </button>
                <button className="btn" style={{ padding: "4px 8px" }} onClick={() => { setChartOpen(false); setSelectedOptionContract(null); }} title="Remove chart from workspace">
                  <X size={12} /> Remove chart
                </button>
                <button
                  style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #059669", background: "rgba(5,150,105,0.1)", color: "#059669", fontWeight: 700, fontSize: 11, cursor: "pointer" }}
                  onClick={() => {
                    const orderSym = selectedOptionContract
                      ? `${selectedOptionContract.underlying}${selectedOptionContract.expiry.replace(/-/g, "")}${selectedOptionContract.strike}${selectedOptionContract.option_type}`
                      : symbol;
                    const orderExch = selectedOptionContract
                      ? selectedOptionContract.underlying === "SENSEX" ? "BFO" : "NFO"
                      : symbol === "NIFTY" || symbol === "BANKNIFTY" ? "NSE_INDEX" : "NSE";
                    setOrderPrefill({ symbol: orderSym, exchange: orderExch, action: "BUY" });
                    ensureOpen("orders");
                  }}
                >
                  Buy
                </button>
                <button
                  style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #DC2626", background: "rgba(220,38,38,0.1)", color: "#DC2626", fontWeight: 700, fontSize: 11, cursor: "pointer" }}
                  onClick={() => {
                    const orderSym = selectedOptionContract
                      ? `${selectedOptionContract.underlying}${selectedOptionContract.expiry.replace(/-/g, "")}${selectedOptionContract.strike}${selectedOptionContract.option_type}`
                      : symbol;
                    const orderExch = selectedOptionContract
                      ? selectedOptionContract.underlying === "SENSEX" ? "BFO" : "NFO"
                      : symbol === "NIFTY" || symbol === "BANKNIFTY" ? "NSE_INDEX" : "NSE";
                    setOrderPrefill({ symbol: orderSym, exchange: orderExch, action: "SELL" });
                    ensureOpen("orders");
                  }}
                >
                  Sell
                </button>
              </div>
            </div>

            {chartMsg && (
              <div className="mono" style={{ padding: "6px 10px", borderRadius: 7, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11, color: "#9A3412", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>{chartMsg}</span>
                <button onClick={() => setChartMsg(null)} style={{ border: "none", background: "transparent", cursor: "pointer", color: "#9A3412", fontWeight: 700 }}>×</button>
              </div>
            )}

            <div style={{ flex: 1, minHeight: 330 }}>
              <StudioChartsCanvas
                candles={visibleCandles}
                indicatorValues={indicator === "none" ? [] : visibleInd}
                theme={WHITE_ORANGE_CHART_THEME}
                height={375}
                showOiPane={true}
              />
            </div>

            <div style={{ padding: "7px 12px", borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA", color: "#7C2D12", fontSize: 11.5 }}>
              Open <strong>Tools</strong> to browse workspaces and tools. Each opens here in one focused panel.
            </div>
            </> : <OrbitalGlobeEmptyState onAddChart={() => setChartOpen(true)} />}
          </div>
        )}

        {/* FOCUSED SINGLE RIGHT WORKSPACE PANEL (ZERO STACKED CLUTTER) */}
        {openPanels.length > 0 && (() => {
          const activePanel = openPanels[0];
          const widePanel =
            activePanel === "vault" ||
            activePanel === "oaworkspace" ||
            activePanel === "suite" ||
            activePanel === "orders" ||
            activePanel === "watchlists" ||
            activePanel === "backtest" ||
            activePanel === "downloader";
          return (
            <div
              style={{
                position: "absolute",
                zIndex: 30,
                top: 0,
                right: 0,
                left: activePanel === "vault" ? 0 : undefined,
                bottom: 0,
                width: activePanel === "vault" ? "auto" : oaFullCanvas && activePanel === "oaworkspace" ? "100%" : activePanel === "downloader" ? "min(760px, 84vw)" : widePanel ? "min(680px, 84vw)" : expandedPanel ? "min(690px, 84vw)" : "min(580px, 84vw)",
                maxWidth: "100%",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                minWidth: 0,
                overflowX: "hidden",
                overflowY: "auto",
                padding: 10,
                border: "1px solid #F97316",
                borderRadius: 12,
                background: "#FFFBF6",
                boxShadow: "0 18px 48px rgba(41, 24, 12, .24)",
              }}
            >
              {activePanel === "vault" && <VaultInventoryPanel onClose={() => togglePanel("vault")} />}

              {activePanel === "downloader" && (
                <section className="panel" style={{ padding: 12, borderColor: "#EA580C", display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Download size={15} color="#EA580C" />
                      <strong style={{ fontSize: 13.5 }}>Historical Data Downloads</strong>
                    </div>
                    <button className="btn" style={{ padding: "3px 6px" }} aria-label="Close downloads" onClick={() => togglePanel("downloader")}><X size={13} /></button>
                  </div>
                  <UniversalDownloadCenter onStarted={(message) => { setChartMsg(message); refreshVaultCoverage(); }} />
                </section>
              )}

              {activePanel === "watchlists" && (
                <WatchlistsPanel
                  activeSymbol={symbol}
                  onSelectSymbol={(sym) => selectSpotSymbol(sym)}
                  onOrderSymbol={(sym, exch, act) => {
                    setOrderPrefill({ symbol: sym, exchange: exch, action: act });
                    ensureOpen("orders");
                  }}
                  onVaultUpdated={() => {
                    refreshVaultCoverage();
                    setReloadTick((n) => n + 1);
                  }}
                  onClose={() => togglePanel("watchlists")}
                />
              )}

              {activePanel === "brokers" && (
                <BrokerHubPopout oaStatus={oaStatus} execStatus={execStatus} onRefreshStatus={() => { refreshOaStatus(); refreshExecStatus(); refreshBrokerProfiles(); refreshVaultCoverage(); setReloadTick((n) => n + 1); }} onOpenInApp={openOaModule} onClose={() => togglePanel("brokers")} />
              )}

              {activePanel === "orders" && (
                <OrdersWorkspace
                  symbol={symbol}
                  oaStatus={oaStatus}
                  execStatus={execStatus}
                  prefill={orderPrefill}
                  onRefreshAll={() => {
                    refreshOaStatus();
                    refreshExecStatus();
                  }}
                  onClose={() => togglePanel("orders")}
                />
              )}

              {activePanel === "chain" && (
                <OptionChainPopout
                  key={`${chainFocus?.mode || "auto"}_${chainFocus?.underlying || symbol}_${chainFocus?.expiry || ""}_${chainFocus?.atIst || ""}_${chainFocus?.highlightStrike || ""}`}
                  underlying={symbol}
                  oaStatus={oaStatus}
                  initialFocus={chainFocus}
                  onPickStrikeOrder={(s, exch, act) => {
                    setOrderPrefill({ symbol: s, exchange: exch, action: act });
                    ensureOpen("orders");
                  }}
                  onOpenOptionChart={(contract) => {
                    setSelectedOptionContract(contract);
                    setSymbol(contract.underlying.toUpperCase());
                    setChartOpen(true);
                    setTimeframe("5m");
                    setHistorySpan("ALL");
                  }}
                  onSelectUnderlyingChart={(sym) => selectSpotSymbol(sym)}
                  onClose={() => togglePanel("chain")}
                />
              )}

              {activePanel === "backtest" && (
                <div className="panel" style={{ padding: 14, borderColor: "#EA580C", display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <BarChart3 size={15} color="#EA580C" />
                      <strong style={{ fontSize: 13.5 }}>Dynamic Strategy &amp; Backtest ({btSummary.run_id || "Vault"})</strong>
                    </div>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                      <button
                        onClick={() => setBtViewMode("BUILDER")}
                        style={{
                          padding: "4px 9px",
                          borderRadius: 6,
                          border: "1px solid #EFE3D4",
                          background: btViewMode === "BUILDER" ? "#EA580C" : "#FFFBF6",
                          color: btViewMode === "BUILDER" ? "#FFFFFF" : "#111114",
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        <SlidersHorizontal size={11} style={{ marginRight: 4, verticalAlign: "middle" }} />
                        Build &amp; DAG
                      </button>
                      <button
                        onClick={() => setBtViewMode("RESULTS")}
                        style={{
                          padding: "4px 9px",
                          borderRadius: 6,
                          border: "1px solid #EFE3D4",
                          background: btViewMode === "RESULTS" ? "#EA580C" : "#FFFBF6",
                          color: btViewMode === "RESULTS" ? "#FFFFFF" : "#111114",
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        <BarChart3 size={11} style={{ marginRight: 4, verticalAlign: "middle" }} />
                        Quick Summary
                      </button>
                      <button
                        className="btn"
                        style={{ padding: "3px 8px", fontSize: 10.5, borderColor: "#EA580C", color: "#9A3412", background: "#FFF7ED" }}
                        onClick={() => selectSuite("backtest_report")}
                        title="Open complete backtest analytics in dedicated tab"
                      >
                        Full Report Tab
                      </button>
                      <button className="btn" style={{ padding: "3px 6px" }} onClick={() => setExpandedPanel(expandedPanel === "backtest" ? null : "backtest")}>
                        {expandedPanel === "backtest" ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                      </button>
                      <button className="btn" style={{ padding: "3px 6px" }} onClick={() => togglePanel("backtest")}><X size={13} /></button>
                    </div>
                  </div>

                  {btMsg && <div className="mono" style={{ padding: "6px 9px", borderRadius: 6, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11, color: "#9A3412" }}>{btMsg}</div>}

                  {btViewMode === "BUILDER" ? (
                    <StrategyBuilderPanel
                      activeSymbol={symbol}
                      onRunComplete={(res) => {
                        applyBacktestDetail(res);
                        setBtMsg(`Backtest #${res.run_id} finished (${res.duration_ms}ms) · Net ${formatINR(res.metrics.net_paise)}`);
                      }}
                      onOpenReportTab={() => selectSuite("backtest_report")}
                      onDeployLive={(payload) => deployStrategyLive(payload)}
                    />
                  ) : (
                    <div style={{ display: "grid", gap: 10 }}>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #EFE3D4", paddingBottom: 6 }}>
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          {(["OVERVIEW", "PARAMETERS", "CHARGES", "LEDGER"] as const).map((t) => (
                            <button
                              key={t}
                              onClick={() => setActiveBtTab(t)}
                              style={{
                                padding: "4px 9px",
                                borderRadius: 6,
                                border: "1px solid #EFE3D4",
                                background: activeBtTab === t ? "#EA580C" : "#FFFBF6",
                                color: activeBtTab === t ? "#FFFFFF" : "#111114",
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                            >
                              {t === "OVERVIEW" ? "KPIs" : t === "PARAMETERS" ? "Params" : t === "CHARGES" ? "Taxes" : `Trades (${trades.length})`}
                            </button>
                          ))}
                        </div>
                        <div style={{ display: "flex", gap: 5 }}>
                          <button className="btn btn-primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => selectSuite("backtest_report")}>
                            Open Full Report Tab
                          </button>
                          {btSummary.run_id && (
                            <button
                              className="btn"
                              style={{ padding: "4px 8px", fontSize: 11 }}
                              onClick={() => window.open(`/?bt_report=${encodeURIComponent(btSummary.run_id)}`, "_blank", "noopener")}
                              title="Open in new browser tab"
                            >
                              <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                      </div>

                      {activeBtTab === "OVERVIEW" && (
                        <div style={{ display: "grid", gap: 8 }}>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                            <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                              <div style={{ fontSize: 10.5, color: "#6B7280" }}>Net Profit</div>
                              <div className="mono" style={{ fontSize: 15, fontWeight: 800, color: "#059669" }}>{btSummary.net_inr}</div>
                            </div>
                            <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                              <div style={{ fontSize: 10.5, color: "#6B7280" }}>PF · Win Rate</div>
                              <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>{btSummary.profit_factor} · {btSummary.win_rate_pct}%</div>
                            </div>
                            <div style={{ padding: 9, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                              <div style={{ fontSize: 10.5, color: "#6B7280" }}>Max Drawdown</div>
                              <div className="mono" style={{ fontSize: 14, fontWeight: 700, color: "#DC2626" }}>-{btSummary.max_dd_inr}</div>
                            </div>
                          </div>
                          <div style={{ padding: 9, borderRadius: 8, background: "#FFF7ED", border: "1px solid #FED7AA", fontSize: 11 }}>
                            Click <strong>Open Full Report Tab</strong> or <strong>New Browser Tab ↗</strong> for interactive Equity Curve, MFE/MAE Highest Profit &amp; Deepest Loss timings, and Expiry-by-Expiry ledger.
                          </div>
                        </div>
                      )}

                      {activeBtTab === "PARAMETERS" && (
                        <div className="mono" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 11 }}>
                          <div style={{ padding: 8, borderRadius: 6, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                            <div>Run ID: {btSummary.run_id}</div>
                            <div>Sharpe: {latestRun?.metrics?.sharpe_ratio ?? "-"} · Sortino: {latestRun?.metrics?.sortino_ratio ?? "-"}</div>
                          </div>
                          <div style={{ padding: 8, borderRadius: 6, background: "#FFFBF6", border: "1px solid #EFE3D4" }}>
                            <div>Trades: {btSummary.total_trades} · PF: {btSummary.profit_factor}</div>
                            <div>Days: {latestRun?.metrics?.total_days ?? "-"} ({latestRun?.metrics?.day_win_rate_pct ?? "-"}% Win)</div>
                          </div>
                        </div>
                      )}

                      {activeBtTab === "CHARGES" && (
                        <div className="mono" style={{ padding: 10, borderRadius: 8, background: "#FFFBF6", border: "1px solid #EFE3D4", fontSize: 11 }}>
                          <div>Total Statutory Taxes &amp; Slippage: <strong style={{ color: "#DC2626" }}>{btSummary.charges_inr}</strong></div>
                          <div style={{ marginTop: 4, color: "#4B5563" }}>Brokerage Rs 20/order + STT + NSE Txn + SEBI + GST 18% + Stamp Duty + Slippage</div>
                        </div>
                      )}

                      {activeBtTab === "LEDGER" && (
                        <div style={{ maxHeight: 240, overflowY: "auto" }}>
                          <table className="grid mono" style={{ fontSize: 11 }}>
                            <thead>
                              <tr><th>Leg</th><th>Strike</th><th>Entry→Exit</th><th>Reason</th><th style={{ textAlign: "right" }}>Net ₹</th></tr>
                            </thead>
                            <tbody>
                              {trades.map((tr, i) => (
                                <tr key={i}>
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
                </div>
              )}

              {activePanel === "surface3d" && (
                <div className="panel" style={{ padding: 14, borderColor: "#F97316", height: 420, display: "flex", flexDirection: "column" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Box size={15} color="#EA580C" />
                      <strong style={{ fontSize: 13.5 }}>3D Quantitative Surface (Three.js)</strong>
                    </div>
                    <button className="btn" style={{ padding: "3px 6px" }} onClick={() => togglePanel("surface3d")}><X size={13} /></button>
                  </div>
                  <QuantSurface3D spot={lastBar?.close ?? 25144} slPct={25} />
                </div>
              )}

              {activePanel === "suite" && (
                <OpenAlgoSuitePopout onOpenInApp={openOaModule} onClose={() => togglePanel("suite")} />
              )}

              {activePanel === "oaworkspace" && (
                <OpenAlgoWorkspacePopout
                  route={oaWorkspaceRoute}
                  title={oaWorkspaceTitle}
                  fullCanvas={oaFullCanvas}
                  onSelectRoute={(r, t) => {
                    setOaWorkspaceRoute(r);
                    setOaWorkspaceTitle(t || r);
                  }}
                  onToggleFullCanvas={() => setOaFullCanvas((v) => !v)}
                  onShowAllTools={() => {
                    setOaFullCanvas(false);
                    setOpenPanels(["suite"]);
                  }}
                  onClose={() => {
                    setOaFullCanvas(false);
                    togglePanel("oaworkspace");
                  }}
                />
              )}

              {activePanel === "copilot" && (
                <div className="panel" style={{ padding: 14, borderColor: "#EA580C", display: "grid", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Bot size={15} color="#EA580C" />
                      <strong style={{ fontSize: 13.5 }}>Antigravity AI Copilot (`indian-mt-mcp`)</strong>
                    </div>
                    <button className="btn" style={{ padding: "3px 6px" }} onClick={() => togglePanel("copilot")}><X size={13} /></button>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input className="input" style={{ flex: 1 }} value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Ask Antigravity to run a strategy or scan..." />
                    <button
                      className="btn btn-primary"
                      onClick={async () => {
                        if (!aiPrompt.trim()) return;
                        await apiFetch("/ai/jobs", { method: "POST", body: JSON.stringify({ prompt: aiPrompt }) });
                        setAiPrompt("");
                        apiFetch<{ jobs: typeof aiJobs }>("/ai/jobs").then((r) => setAiJobs(r.jobs)).catch(() => { });
                      }}
                    >
                      Queue AI
                    </button>
                  </div>
                  <div style={{ display: "grid", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                    {aiJobs.map((j) => (
                      <div key={j.id} style={{ padding: 8, borderRadius: 6, background: "#FFFBF6", border: "1px solid #EFE3D4", fontSize: 11.5 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                          <span>{j.status}</span>
                          <span className="mono">{j.id}</span>
                        </div>
                        <div>{j.prompt}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* NON-OVERLAPPING BOTTOM WHITE & ORANGE POP-OUT DOCK */}
      <footer style={{ display: "none", flexShrink: 0, justifyContent: "center", padding: "4px 14px 10px" }}>
        <div
          style={{
            padding: "6px 10px",
            borderRadius: 14,
            background: "#FFFFFF",
            border: "1px solid #FDBA74",
            boxShadow: "0 10px 30px rgba(234, 88, 12, 0.1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexWrap: "wrap",
            gap: 5,
          }}
        >
          <span className="mono" style={{ fontSize: 10.5, color: "#EA580C", fontWeight: 700, padding: "0 4px" }}>
            POP-OUT DOCK:
          </span>
          {dockItems.map((item) => {
            const active = openPanels.includes(item.key);
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                onClick={() => togglePanel(item.key)}
                style={{
                  padding: "5px 9px",
                  borderRadius: 8,
                  border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                  background: active ? "#EA580C" : "#FFFBF6",
                  color: active ? "#FFFFFF" : "#111114",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  whiteSpace: "nowrap",
                }}
              >
                <Icon size={13} />
                {item.label}
                {active ? " ✓" : " +"}
              </button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
