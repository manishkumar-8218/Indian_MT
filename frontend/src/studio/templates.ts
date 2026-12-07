export type TemplateId = "sovereign-minimal" | "bespoke-desk" | "kagaz-broadsheet" | "grid-matrix" | "pulse-minimal";

export interface CandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi: number;
}

export interface StudioTemplateMeta {
  id: TemplateId;
  name: string;
  tagline: string;
  vibe: string;
  modeLabel: "White × Saffron Minimal" | "Daylight Saffron Desk" | "Ivory Editorial" | "Peach Algo Matrix" | "Crisp White Zen";
  bestFor: string;
  palette: Array<{ name: string; hex: string }>;
  fonts: { ui: string; display: string; mono: string };
  chartTheme: {
    bg: string;
    grid: string;
    text: string;
    border: string;
    up: string;
    down: string;
    accent: string;
    oi: string;
    vol: string;
  };
  asciiLayout: string;
  zones: Array<{ zone: string; ratio: string; purpose: string }>;
}

const WHITE_ORANGE_CHART_BASE = {
  bg: "#FFFFFF",
  grid: "#F4EDE4",
  text: "#111114",
  border: "#EFE3D4",
  up: "#059669",
  down: "#DC2626",
  accent: "#EA580C",
  oi: "#7C3AED",
  vol: "#F97316",
};

export const STUDIO_TEMPLATES: StudioTemplateMeta[] = [
  {
    id: "sovereign-minimal",
    name: "0. White × Saffron Pop-Out",
    tagline: "Single-Canvas Institutional Workstation + Pop-Out Strategy, Backtest, OpenAlgo & 3D WebGL Panels",
    vibe: "Crisp ivory surfaces, warm saffron-orange highlights, black ink typography & macOS-style Pop-Out Dock",
    modeLabel: "White × Saffron Minimal",
    bestFor: "Zero screen-switching: Pure chart stays pinned while Strategy Builder, Backtest Params, OpenAlgo & 3D Surface pop out on demand",
    palette: [
      { name: "Alabaster Canvas", hex: "#FFFBF6" },
      { name: "Pure Card", hex: "#FFFFFF" },
      { name: "Saffron Orange", hex: "#EA580C" },
      { name: "Black Ink", hex: "#111114" },
      { name: "Profit Emerald", hex: "#059669" },
    ],
    fonts: { ui: "Plus Jakarta Sans", display: "Plus Jakarta Sans", mono: "JetBrains Mono" },
    chartTheme: WHITE_ORANGE_CHART_BASE,
    asciiLayout: `+-----------------------------------------------------------------------------------+
| [IMT] Search NIFTY/RELIANCE | [Upstox / 39 Brokers] | [Trade/Order] | [Kill All]  |
+---------------------------------------------+-------------------------------------+
| PURE UNINTERRUPTED 3-PANE WHITE CHART       | STACKABLE WHITE+ORANGE POP-OUTS:    |
|   NIFTY 25,144.30 (VWAP + Volume + OI)      | [1] Custom Strategy & DAG Builder   |
|                                             | [2] Backtest Params, Charges & Logs |
|   (Never leaves chart!)                     | [3] 3D Three.js / Live Option Chain |
+---------------------------------------------+-------------------------------------+
| FLOATING DOCK: [Brokers] [Orders] [Chain] [Strategy] [Backtest] [3D] [OA Suite]   |
+-----------------------------------------------------------------------------------+`,
    zones: [
      { zone: "Minimalist White Command Bar", ratio: "48px Floating Top", purpose: "Search 3,047 stocks, feed selector, OpenAlgo connect & Kill All" },
      { zone: "Pinned Light Chart Canvas", ratio: "Always Visible Left", purpose: "Candlesticks + VWAP + Volume + OI never disappears" },
      { zone: "Pop-Out Stackable Drawers", ratio: "540px–690px Right", purpose: "Open/close Custom Strategy, Backtest Params, 3D WebGL, Option Chain, Orders & OpenAlgo" },
      { zone: "Floating White & Orange Dock", ratio: "Bottom Center Island", purpose: "1-click add/remove pop-out modules without changing screens" },
    ],
  },
  {
    id: "bespoke-desk",
    name: "1. Daylight Saffron Desk",
    tagline: "Multi-Pane Crisp White Terminal + Docked Option Chain",
    vibe: "Bright parchment white, warm orange hairlines, black monospace numbers",
    modeLabel: "Daylight Saffron Desk",
    bestFor: "Active intraday & expiry options scalpers watching Spot + OI + Blotter on one white screen",
    palette: [
      { name: "Warm Snow", hex: "#FFFBF6" },
      { name: "Crisp White", hex: "#FFFFFF" },
      { name: "Saffron Accent", hex: "#EA580C" },
      { name: "Black Ink", hex: "#111114" },
      { name: "Bull Emerald", hex: "#059669" },
    ],
    fonts: { ui: "IBM Plex Sans", display: "IBM Plex Sans", mono: "JetBrains Mono" },
    chartTheme: WHITE_ORANGE_CHART_BASE,
    asciiLayout: `+-----------------------------------------------------------------------------------+
| [IMT] DESK | Broker Switch: Upstox / 39 OpenAlgo | SANDBOX | Vault 6.18 GB | [AI] |
+----+-------------+---------------------------------------------+------------------+
| TL | WATCHLIST   | NIFTY 5m | VWAP + EMA20 | Replay [>||]      | OPTION CHAIN / AI|
| [+] | NIFTY   +0.7| [CANDLESTICK + VOLUME + OI PANE]            | CE OI | STK | PE |
| [/] | BANKNF  +0.4|                                             | 4.2M  |24500|3.9M|
| [F] | RELIANC -0.2+---------------------------------------------+ 6.1M  |24550|5.8M|
| [M] | TCS     +1.1| DOCK: [Tradebook | Strategy | Backtests]    | [AI Copilot Box] |
+----+-------------+---------------------------------------------+------------------+`,
    zones: [
      { zone: "Drawing Rail", ratio: "44px Fixed Left", purpose: "Crosshair, trendline, Fib & bar replay controls" },
      { zone: "Watchlist Strip", ratio: "215px Left", purpose: "Instant switch across 3,047 NSE equities + indices" },
      { zone: "3-Pane Chart + Dock", ratio: "Flex Center (58%)", purpose: "Price+VWAP / Volume / OI stacked above resizable blotter" },
      { zone: "Option Chain / AI", ratio: "285px Right", purpose: "CE/PE OI buildup, IV skew & Antigravity MCP chat" },
    ],
  },
  {
    id: "kagaz-broadsheet",
    name: "2. Kagaz Broadsheet",
    tagline: "Swiss Daylight Archival-Paper Quant Studio",
    vibe: "Warm cotton paper, saffron-amber highlights, crisp black serif editorial craft",
    modeLabel: "Ivory Editorial",
    bestFor: "Daytime backtest research, multi-year quantitative review & stress-free long reading",
    palette: [
      { name: "Cotton Paper", hex: "#FFFBF6" },
      { name: "Crisp Chalk", hex: "#FFFFFF" },
      { name: "Sand Rule", hex: "#EFE3D4" },
      { name: "Burnt Saffron", hex: "#EA580C" },
      { name: "Black Ink", hex: "#111114" },
    ],
    fonts: { ui: "IBM Plex Sans", display: "Newsreader", mono: "JetBrains Mono" },
    chartTheme: WHITE_ORANGE_CHART_BASE,
    asciiLayout: `+-----------------------------------------------------------------------------------+
| Indian MT  Research Journal   [Market | Leg Matrix | Backtests | Brokers | DAG]   |
+---------------------------------------------------+-------------------------------+
| Quantitative Price Study: NIFTY 50 (Newsreader)   | BACKTEST EDGE SHEET           |
|                                                   | Net: +Rs 10,020.48 | PF: 1.34 |
| [62% Clean Light Canvas Chart + VWAP + Trades]    | Win: 40.91% | Fees: Rs 1,535  |
|                                                   | [Mini Equity Curve Area]      |
+---------------------------------------------------+-------------------------------+
| SWISS RULED LEDGER: Strike | Side | Entry | Exit | Reason | Net INR               |
+-----------------------------------------------------------------------------------+`,
    zones: [
      { zone: "Editorial Masthead", ratio: "54px Top", purpose: "Quiet paper header with inline underline navigation" },
      { zone: "Hero Chart Canvas", ratio: "62% Top-Left", purpose: "High-contrast daylight OHLCV + indicator overlays" },
      { zone: "Quant Edge Sheet", ratio: "38% Top-Right", purpose: "Institutional ratios, charges breakdown & sparkline" },
      { zone: "Ruled Strategy / Ledger", ratio: "Full Bottom", purpose: "Zero-card tabular tradebook & leg builder rules" },
    ],
  },
  {
    id: "grid-matrix",
    name: "3. GridMatrix Peach & Snow",
    tagline: "Visual Strategy Matrix + Payoff + Connected DAG (Light Edition)",
    vibe: "Snow white grids, warm peach borders, crisp saffron & emerald signals",
    modeLabel: "Peach Algo Matrix",
    bestFor: "Systematic options sellers designing multi-leg straddles, Wait&Trade & Connected DAGs",
    palette: [
      { name: "Alabaster Grid", hex: "#FFFBF6" },
      { name: "Pure Panel", hex: "#FFFFFF" },
      { name: "Peach Border", hex: "#FED7AA" },
      { name: "Saffron Signal", hex: "#EA580C" },
      { name: "Black Font", hex: "#111114" },
    ],
    fonts: { ui: "IBM Plex Sans", display: "Space Grotesk", mono: "JetBrains Mono" },
    chartTheme: WHITE_ORANGE_CHART_BASE,
    asciiLayout: `+-----+--------------------------------------------+--------------------------------+
| RAIL| TOP-LEFT: MODULAR LEG MATRIX (CE/PE/Delta) | TOP-RIGHT: EXPIRY + T+0 PAYOFF |
| [C] | [SELL CE | ATM | SL 25% | RE_COST x2]      |     /\\                         |
| [S] | [SELL PE | ATM | SL 25% | RE_ASAP x1]      |    /  \\  Spot 24,550           |
| [D] +--------------------------------------------+---+----------------------------+
| [B] | BOTTOM-LEFT: SYNCED PRICE CHART            | BOTTOM-RIGHT: STRATEGY DAG     |
| [V] | Spot Candles + Entry/SL Time Markers       | [S1 Straddle]--(On SL)-->[S2]  |
+-----+--------------------------------------------+--------------------------------+`,
    zones: [
      { zone: "Icon Navigation Rail", ratio: "54px Left", purpose: "Fast mode jump between Strategy, DAG, Data & Live" },
      { zone: "Leg Matrix Quadrant", ratio: "55% Top-Left", purpose: "ATM / Closest-Rs / |Delta| legs + Trail + Re-Entry" },
      { zone: "Live Payoff Curve", ratio: "45% Top-Right", purpose: "Visual expiry vs intraday T+0 curve + Portfolio Greeks" },
      { zone: "Chart + Connected DAG", ratio: "50/50 Bottom", purpose: "Price chart paired directly beside S1->S2 DAG nodes" },
    ],
  },
  {
    id: "pulse-minimal",
    name: "4. Pulse Crisp White Zen",
    tagline: "Zen Full-Canvas Light Workspace + Floating Saffron Pill",
    vibe: "Pure sunlit white matte, generous breathing room, crisp orange focus states",
    modeLabel: "Crisp White Zen",
    bestFor: "Distraction-free discretionary + AI-assisted analysis with quick Cmd+K switching",
    palette: [
      { name: "Snow Matte", hex: "#FFFFFF" },
      { name: "Warm Wash", hex: "#FFFBF6" },
      { name: "Sand Hairline", hex: "#EFE3D4" },
      { name: "Bright Saffron", hex: "#F97316" },
      { name: "Black Font", hex: "#111114" },
    ],
    fonts: { ui: "Plus Jakarta Sans", display: "Plus Jakarta Sans", mono: "JetBrains Mono" },
    chartTheme: WHITE_ORANGE_CHART_BASE,
    asciiLayout: `+-----------------------------------------------------------------------------------+
|   [ Indian MT ]   ( Cmd+K Search NIFTY, RELIANCE... )   [Market|Build|Lab]  [AI]  |
+-----------------------------------------------------------------------------------+
|  NIFTY 25,144.30 (+0.68%)                         [1m] [5m] [15m] [VWAP] [Replay] |
|                                                                                   |
|                    80%+ UNOBSTRUCTED PURE EDGE-TO-EDGE CHART                      |
|                                                                     +-----------+ |
|  +---------------------------------+                                | Copilot / | |
|  | Floating Mini Strip: NIFTY/REL  |                                | Quick Leg | |
|  +---------------------------------+                                +-----------+ |
+-----------------------------------------------------------------------------------+`,
    zones: [
      { zone: "Floating Command Bar", ratio: "Floating Top Pill", purpose: "Quick search, mode pills & safe Sandbox indicator" },
      { zone: "Full-Bleed White Canvas", ratio: "82%+ Viewport", purpose: "Zero sidebar bloat; uninterrupted chart or Lab focus" },
      { zone: "Floating Mini Strip", ratio: "Bottom-Left Overlay", purpose: "1-click jump across top watched symbols" },
      { zone: "Slide-Over Inspector", ratio: "310px Collapsible Right", purpose: "Antigravity AI Copilot & instant 1-click Backtest" },
    ],
  },
];

export interface DemoOptionRow {
  strike: number;
  ceOiLakh: number;
  ceChgPct: number;
  ceLtp: number;
  iv: number;
  deltaCe: number;
  peLtp: number;
  peChgPct: number;
  peOiLakh: number;
}

export const DEMO_WATCHLIST = [
  { symbol: "NIFTY", segment: "NSE_INDEX", price: 25144.3, chgPct: 0.68 },
  { symbol: "BANKNIFTY", segment: "NSE_INDEX", price: 61034.1, chgPct: 0.42 },
  { symbol: "SENSEX", segment: "BSE_INDEX", price: 77502.12, chgPct: 0.54 },
  { symbol: "RELIANCE", segment: "NSE_EQ", price: 1339.7, chgPct: -0.24 },
  { symbol: "TCS", segment: "NSE_EQ", price: 2407.5, chgPct: 1.12 },
];

export const DEMO_OPTION_CHAIN: DemoOptionRow[] = [
  { strike: 25000, ceOiLakh: 24.5, ceChgPct: -8.2, ceLtp: 212.4, iv: 13.8, deltaCe: 0.67, peLtp: 64.1, peChgPct: 14.5, peOiLakh: 61.2 },
  { strike: 25050, ceOiLakh: 31.0, ceChgPct: -4.1, ceLtp: 175.8, iv: 13.4, deltaCe: 0.61, peLtp: 78.9, peChgPct: 11.2, peOiLakh: 54.8 },
  { strike: 25100, ceOiLakh: 46.2, ceChgPct: 6.4, ceLtp: 142.3, iv: 13.1, deltaCe: 0.54, peLtp: 97.4, peChgPct: 8.7, peOiLakh: 68.4 },
  { strike: 25150, ceOiLakh: 72.8, ceChgPct: 18.9, ceLtp: 112.5, iv: 12.9, deltaCe: 0.48, peLtp: 118.2, peChgPct: 19.3, peOiLakh: 71.1 },
  { strike: 25200, ceOiLakh: 84.1, ceChgPct: 22.1, ceLtp: 86.2, iv: 13.0, deltaCe: 0.41, peLtp: 144.6, peChgPct: 5.1, peOiLakh: 42.3 },
  { strike: 25250, ceOiLakh: 63.7, ceChgPct: 12.6, ceLtp: 64.4, iv: 13.2, deltaCe: 0.34, peLtp: 174.1, peChgPct: -3.2, peOiLakh: 29.0 },
  { strike: 25300, ceOiLakh: 59.0, ceChgPct: 9.8, ceLtp: 46.9, iv: 13.6, deltaCe: 0.27, peLtp: 208.5, peChgPct: -7.4, peOiLakh: 18.6 },
];

export const DEMO_BACKTEST = {
  run_id: "demo_straddle_920",
  duration_ms: 8420,
  metrics: {
    total_trades: 22,
    wins: 13,
    losses: 9,
    win_rate_pct: 59.09,
    gross_paise: 1684500,
    total_charges_paise: 153552,
    net_paise: 1530948,
    profit_factor: 1.72,
    max_drawdown_paise: 942000,
  },
  trades: [
    { leg_id: "ce_01", side: "SELL", option_type: "CE", strike: 25150, entry: 128.05, exit: 94.2, qty: 75, net: 2398.5, reason: "EOD" },
    { leg_id: "pe_01", side: "SELL", option_type: "PE", strike: 25150, entry: 124.4, exit: 155.5, qty: 75, net: -2482.1, reason: "SL 25%" },
    { leg_id: "pe_re1", side: "SELL", option_type: "PE", strike: 25150, entry: 141.2, exit: 88.6, qty: 75, net: 3792.4, reason: "EOD (RE_COST)" },
    { leg_id: "ce_02", side: "SELL", option_type: "CE", strike: 25200, entry: 118.9, exit: 74.1, qty: 75, net: 3214.0, reason: "TRAIL" },
  ],
};

export function generateDemoCandles(symbol: string, count = 140): { candles: CandleBar[]; vwap: Array<number | null> } {
  const baseMap: Record<string, number> = {
    NIFTY: 24980,
    BANKNIFTY: 60650,
    SENSEX: 77100,
    RELIANCE: 1332,
    TCS: 2385,
  };
  let price = baseMap[symbol] ?? 24980;
  const step = price > 10000 ? 18 : 2.6;
  const startSec = 1736912700;
  const candles: CandleBar[] = [];
  const vwap: Array<number | null> = [];
  let pvSum = 0;
  let vSum = 0;

  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.22) * step * 0.65 + Math.cos(i * 0.08) * step * 0.45 + ((i % 7 === 0 ? 1 : -0.45) * step * 0.35);
    const open = Number(price.toFixed(2));
    const close = Number(Math.max(10, open + wave).toFixed(2));
    const high = Number((Math.max(open, close) + Math.abs(Math.sin(i * 0.9)) * step * 0.7).toFixed(2));
    const low = Number((Math.min(open, close) - Math.abs(Math.cos(i * 0.7)) * step * 0.65).toFixed(2));
    const volume = Math.round(14000 + Math.abs(Math.sin(i * 0.4)) * 38000);
    const oi = symbol.includes("NIFTY") || symbol === "SENSEX" ? Math.round(1250000 + i * 3200 + Math.sin(i * 0.2) * 28000) : 0;
    const typical = (high + low + close) / 3;
    pvSum += typical * volume;
    vSum += volume;
    vwap.push(Number((pvSum / vSum).toFixed(2)));
    candles.push({ time: startSec + i * 300, open, high, low, close, volume, oi });
    price = close;
  }
  return { candles, vwap };
}
