# 02 — Functional & Non-Functional Requirements

## 1. Functional Requirements (FR)

### FR-1: Multi-Source Historical Data Vault & Downloader
- **FR-1.1 Hugging Face Bulk Seeder:**
  - Connect to `xxparthparekhxx/indian-stock-market-minute-data` (and optionally `Pavan2pk/nse-options-intraday` / `thetrademarkk/india-index-options-1m`).
  - Support date-window filtering (default: last 2 years) using HTTP range-request / Parquet predicate pushdown so only required shards/row-groups download.
  - Validate row counts, monotonic timestamps, and ingest `symbols.csv`, `calendar.csv`, and `adjustments.csv` metadata.
- **FR-1.2 1-Click Broker Toggle & Connector Hub:**
  - UI exposes instant toggle cards for **Upstox (v3 + Plus)**, **DhanHQ (v2)**, and **Angel One (SmartAPI)**.
  - Users can set one active primary source OR enable **Auto-Fallback / Best-Source Routing** (e.g., Dhan for Rolling Options w/ OI+IV, Upstox Plus for specific expired strikes/futures & equity gaps).
- **FR-1.3 Sequence-Preserving Historical Download Manager:**
  - Select Asset Class (`Equity`, `Index`, `Futures`, `Options` — active OR expired), Symbol/Underlying, Expiry/Strike range, Interval (`1m`, `3m`, `5m`, `15m`, `1h`, `1d`), and Date Range.
  - Click **Start Download** → creates a persistent, resumable job queue with live progress bar, ETA, API quota gauge, pause/resume, and automatic chunking (1-month chunks for Upstox 1m, 90-day chunks for Dhan 1m, 30-day / 8000-bar chunks for Angel One 1m).
  - Normalize every candle into canonical chronological order (`09:15 → 15:29` IST), deduplicated and formatted identically to live market feeds so backtest and live feeds share **one exact schema**.
- **FR-1.4 Daily Auto-Sync & Split/Bonus Audit:**
  - Incremental end-of-day sync from last stored timestamp → current market close, plus automatic handling of exchange holiday calendars and corporate action split/bonus notices.

### FR-2: Interactive Multi-Pane Market Charts
- **FR-2.1 Universal Instrument Explorer:** Search and view charts for any NSE/BSE Stock, Index, Futures contract, or specific Option contract (Active or Expired `CE`/`PE` strike).
- **FR-2.2 Multi-Pane Canvas:** Synchronized crosshairs across:
  - Pane 0: Candlestick / Heikin-Ashi + Overlays (EMA, SMA, VWAP, Supertrend, Bollinger Bands, Spot/ATM marker)
  - Pane 1: Volume Histogram
  - Pane 2: Open Interest (OI) + Change in OI (where available)
  - Optional Pane 3: Oscillators (RSI, MACD, IV / Combined Straddle Premium Chart)
- **FR-2.3 Live-Style Replay & Trade Overlays:**
  - Replay historical 1-minute candles bar-by-bar (`1x`, `5x`, `20x`) exactly like live market movement.
  - Overlay backtest trade entries, SL triggers, Re-entry arrows, Target exits, and MTM curve directly onto the underlying & option charts.

### FR-3: Modular Options & Equity Backtest Engine (Rust Core)
- **FR-3.1 Universal Leg Builder (N-Legs per Strategy):**
  - Direction (`SELL` / `BUY`), Option Type (`CE` / `PE` / `FUT` / `EQ`), Lots/Qty, Expiry (`Weekly-0`, `Weekly-1`, `Monthly-0`, `Monthly-1`, `Custom DTE`).
  - **Strike Selection Modes:** `ATM ± N strikes`, `ATM ± X%`, `Closest Premium (nearest / <= / >= ₹P)`, `Target Delta (|Δ| via Black-Scholes IV)`, `Straddle Width (ATM ± k × Straddle)`, `Exact Strike`.
- **FR-3.2 Ultra-Custom Per-Leg Risk & Execution Rules:**
  - **Entry Timing & Conditions:** Fixed Time (`09:20`), Indicator Trigger (Spot crosses VWAP/ORB/EMA/Supertrend), or **Wait & Trade** (`±X pts` or `±Y%` move from reference price).
  - **Stop Loss & Target:** Points, Percentage of premium, Underlying Spot Points, or Leg MTM ₹.
  - **Trailing Stop Loss:** Step-wise Trail (`Move SL by Y for every X favorable move`), Lock-in Profit (`At ₹A profit, lock SL at ₹B`), **Move Opposite Leg SL to Cost** on one leg's SL.
  - **Re-Entry & Re-Execute:** `RE-ASAP` (immediate), `RE-COST` (wait for original entry price), `RE-MOMENTUM` (re-enter on condition), independent `max_reentries` & `max_reexecutes` counters.
- **FR-3.3 Combined Straddle & Strategy-Level Controls:**
  - Track **Combined Premium (`Leg1 + Leg2 + ...`)** as a synthetic instrument for Combined SL %, Combined Target %, Combined Trail SL, and Combined Wait & Trade.
  - Strategy-level **Max Loss / Max Profit / Overall Trail / Square-off Time / Active Days of Week / VIX Regime Filter**.
- **FR-3.4 Connected Multi-Strategy DAG (Chaining Engine):**
  - Build visual/JSON **Strategy Pipelines** connecting independent strategies `S1`, `S2`, `S3...`:
    - Run strategies **independently** in parallel, **blended as a portfolio**, OR **conditionally chained** (e.g., *"Run `S1 (9:20 Straddle)`; if `S1` hits Combined SL OR MTM <= -₹3,000, trigger `S2 (Directional Trend Buyer)` or `S3 (12:30 Strangle)`"*).
  - Support conditional edges: `ON_START`, `ON_LEG_SL`, `ON_COMBINED_SL`, `ON_TARGET`, `ON_MTM_LE`, `ON_MTM_GE`, `ON_TIME`, `ON_INDICATOR`.
- **FR-3.5 Realistic Indian Market Friction:**
  - Toggleable statutory fee engine: Flat/Pct Brokerage (`₹20/order` default), Sell-side STT (`0.15%`), NSE/BSE Transaction Charge (`~0.035%`), Buy-side Stamp Duty (`0.003%`), SEBI Fee (`₹10/Cr`), `18% GST` on `(Brokerage + Exch + SEBI)`, plus configurable slippage (Fixed pts / % / Expiry multiplier).
- **FR-3.6 Comprehensive Analytics Output:**
  - Net vs Gross P&L, Win Rate, Profit Factor, Max Drawdown (₹ & % + duration), Expectancy, Sharpe/Sortino/Calmar, India VIX / Day-of-Week / Monthly heatmap, Margin estimation, and full CSV/Parquet tradebook export.

### FR-4: AI Copilot Bridge (Antigravity IDE + In-App Drawer)
- **FR-4.1 Prompt-to-Backtest Queue (Zero Extra LLM API Cost Default):**
  - Website UI includes an AI Assistant panel where the user writes natural-language prompts (e.g., *"NIFTY 9:20 short straddle 25% leg SL with 2 RE-COST re-entries test on 2024–2026"*).
  - Prompts write to a local **AI Job Bridge** exposed via **MCP Server (`indian-mt-mcp`)** to Antigravity IDE! Antigravity parses/runs/optimizes the backtest via the local Rust/DuckDB API and pushes live results, equity curves, and insight cards directly back to the Website UI over WebSocket!
- **FR-4.2 Direct Antigravity Operation:** User can also prompt Antigravity directly inside the IDE; results appear in both IDE artifacts and the Web UI's `AI Backtest Feed`.
- **FR-4.3 Optional Cloud LLM Adapter:** Pluggable `CopilotProvider` slot for direct Gemini/Claude API keys in future standalone deployments.

### FR-5: Paper & Guarded Live Execution Engine
- **FR-5.1 Unified Strategy Runtime:** Exact same strategy JSON / Rust VM runs in `BACKTEST`, `REPLAY`, `PAPER (live WSS ticks)`, and `LIVE` modes.
- **FR-5.2 Broker Execution Adapters:** Upstox Order API v3 (with auto-slicing), DhanHQ Super Orders / Order API, Angel One Order API — switchable per account/profile.
- **FR-5.3 Pre-Trade Risk Firewall:** Paper-mode default lock, explicit 2-step Live Arming, max lot cap, max daily loss auto-exit, max orders/min circuit breaker, stale-feed freeze, Static IP verification warning, and persistent Panic Kill Switch.

---

## 2. Non-Functional Requirements (NFR)

| Dimension | Target / Constraint |
| :--- | :--- |
| **Performance (Backtest)** | Single 2-year 1-min index option strategy in **`< 500 ms`**; 100-parameter grid sweep in **`< 15 sec`** via Rust + Rayon. |
| **Performance (Data Query)** | Any single symbol 2-year 1-min scan (`~190k rows`) in **`< 50 ms`** via DuckDB over ZSTD Parquet. |
| **Memory Footprint** | Run smoothly within **16 GB system RAM** (`< 4 GB` peak RSS during backtests via streaming Arrow chunks & symbol-partition pruning). |
| **Storage Budget** | Fit 2-year NSE Equity + Index Options comfortably inside **`D:` (`46.5 GB` free)** (`~10–15 GB` total ZSTD Parquet) with configurable data root path. |
| **Precision & Time** | **Zero IEEE-754 floats for money/prices inside engine**: store **integer paise (`i64`)** (₹100.05 → `10005`). Store timestamps in **UTC epoch microseconds (`i64`)**, render strictly in `Asia/Kolkata` (IST). |
| **Modularity** | Hexagonal backend (`ports` + `adapters`) + Feature-Sliced Frontend (`features/*`); new features plug into registry without touching sibling modules. |
| **Reliability & Idempotency** | Resumable download jobs persisted in SQLite WAL; idempotent order tags (`client_order_id`); append-only immutable execution audit log. |
| **Security** | Broker secrets encrypted locally via Windows DPAPI / OS Keyring (never logged, never committed to git, masked in UI). |
