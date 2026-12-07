# 08 — Bespoke Visual Identity & Frontend Design Direction

> **Frontend Rules:** Derived exclusively for **`Indian MT`** — a high-precision Indian derivatives & equities quantitative workstation. Zero generic SaaS card-grid templates, zero purple-blue AI gradients, zero cliché hero stats boxes.

---

## 1. Visual Concept: *"Dalal Precision Terminal"*
Inspired by institutional execution desks, Swiss financial typography, and warm brass-on-slate instrument gauges — built for **8-hour eye comfort**, zero visual fatigue, sharp scannability of INR figures (`₹`), and instant separation between **Paper Mode** and **Live Capital**.

---

## 2. Design Token System (Define First, Build Second)

### Color Palette (Named Hex Tokens)
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#0C0F14` | Primary terminal canvas (deep neutral graphite — neither harsh `#000` nor blue-purple `#131722` cliché) |
| `--bg-panel` | `#12161E` | Docked panels, sidebars, strategy nodes |
| `--bg-elevated` | `#181D27` | Modals, active dropdowns, hover states |
| `--border-hairline` | `#232A36` | Crisp 1px structural dividers (density via grid lines, not soft shadows!) |
| `--text-primary` | `#ECEAE4` | Warm alabaster ink (reduces glare vs `#FFFFFF` on long sessions) |
| `--text-secondary` | `#949BA8` | Axis labels, timestamps, metadata |
| `--accent-amber` | `#E3A43A` | Active tabs, primary triggers, focus rings, Straddle/Combined markers |
| `--tick-up` | `#24B47E` | Long / CE / Profit / Bullish candle |
| `--tick-down` | `#E5534B` | Short / PE / Loss / Bearish candle & Panic Kill Switch |
| `--mode-paper` | `#3B9AE1` | Unmistakable top-bar badge when in safe Paper/Backtest mode |
| `--mode-live` | `#E5534B` | Unmistakable warning stripe when armed for Live Capital |

### Typography & Numeric Discipline
- **UI & Headings:** `'IBM Plex Sans', system-ui, sans-serif` — clinical legibility at `12px–14px` dense table sizes without feeling generic.
- **Prices, Strikes, Timestamps, MTM, Code:** `'JetBrains Mono', monospace` with **`font-variant-numeric: tabular-nums`** enforced on every number column so ticking prices and MTM never jitter horizontally.
- **Line & Density Rules:** Crisp `2px–4px` border radii (precision instrument aesthetic, NOT puffy `16px` SaaS bubbles); no decorative drop-shadows or gradient washes.

---

## 3. Core Workspace Layout (ASCII Wireframe)

```text
+---------------------------------------------------------------------------------------------------+
| [IMT] Indian MT   | BROKER: [● Dhan Data] [Upstox Exec] | D: 34.2 GB Free | [PAPER] | [KILL ALL] |
+-------+---------------------------------------------------------------------------+---------------+
| NAV   |  NIFTY 24,550  ▲ +0.64%   |  1m  5m  15m  1h  1d   |  [Replay 5x] [Sync]  | AI COPILOT    |
|       +---------------------------------------------------------------------------+---------------+
| Data  |  PANE 0: Candlesticks + VWAP + Entry/Exit Arrows (Lightweight Charts v5)  | > Prompt:     |
| Chart |                                                                           | "Test 9:20    |
| Strat |---------------------------------------------------------------------------|  straddle 25% |
| DAG   |  PANE 1: Volume Histogram                                                 |  SL + 2 re"   |
| Lab   |---------------------------------------------------------------------------|               |
| Live  |  PANE 2: Open Interest (OI) + Change in OI                                | [Antigravity  |
|       +---------------------------------------------------------------------------+  MCP Synced]  |
|       |  ACTIVE STRATEGY / BACKTEST RESULTS STRIP (Equity Curve | Metrics | Legs) |               |
|       |  Net ₹+1,48,240 | Win 64.2% | PF 2.18 | MaxDD -₹14,320 | Taxes ₹18,410   | [Open Full]   |
+-------+---------------------------------------------------------------------------+---------------+
```

---

## 4. Key Screen Ergonomics & Anti-Clutter Rules
1. **1-Click Broker Toggle Dock (`features/data-vault`):** Each broker (`Upstox v3+`, `DhanHQ v2`, `Angel One`) renders as a compact horizontal switch bar showing `[Auth OK / Expired]`, `[Data Active Toggle]`, `[Exec Active Toggle]`, and a live **Quota Bar** (`e.g. 420 / 2,000 per 30m`) — plus a single **"Start Download"** drawer for Equity / Futures / Expired Options.
2. **Modular Leg Matrix (`features/strategy-builder`):** Spreadsheet-clean row per leg (`Sell | CE | Weekly-0 | Delta 0.25 | SL 25% | Trail 10/5 | RE-COST ×2`) with expandable drawer for deep custom triggers (Wait & Trade, Combined Straddle Lock/Trail) — avoiding cramped modal popups.
3. **Visual Strategy DAG (`features/strategy-graph`):** Clean node canvas (`[S1: 9:20 Straddle] ──(On Combined SL)──▶ [S2: Trend Buyer]`) with clear toggle switches to run any node **Combined** or **Standalone**.
4. **Collapsible AI Drawer:** Docked on right (`320px` collapsible to `0px`) so charts always dominate `75%+` of screen real estate.

---

## 5. Accessibility & Performance Budgets
- **60 FPS Canvas Target:** Chart instances live in `useRef`; live ticks update via `.update()` batched in `requestAnimationFrame` — zero full React re-renders per tick.
- **Keyboard-First Power Shortcuts:** `Ctrl+K` Universal Instrument Jump (`NIFTY 24500 CE`), `Space` Play/Pause Replay, `Ctrl+Enter` Run Backtest, `Ctrl+Shift+K` Kill Switch.
- **WCAG AA Contrast & Colorblind Safety:** Pair every green/red P&L value with explicit `+`/`-` signs and directional arrows (`▲`/`▼`) so state never relies solely on color.
- **Responsive Floors:** Optimized for `1280px+` multi-pane trading monitors down to `1024px` laptops (auto-collapses AI Drawer & stacks leg inspector cleanly).
