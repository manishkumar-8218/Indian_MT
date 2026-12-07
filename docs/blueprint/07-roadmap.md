# 07 — Phased Implementation Roadmap

> **Delivery Philosophy:** Ship working vertical slices fast, validate every layer with real market data, and never rewrite earlier layers.

---

## Critical Path Summary
`Phase 0 (Toolchain + Data Seed)` → `Phase 1 (Data Vault + Charts + MVP Rust Engine)` → `Phase 2 (Options Chaining DAG + Friction + AI MCP Bridge)` → `Phase 3 (Paper/Live Execution + Cloud Readiness)`

---

## Phase 0: Environment & Historical Data Foundation (~2–3 Days)
- **T0.1:** Install Rust toolchain (`rustup` / `cargo` for Phase 3 Live Execution daemon) & isolated Python `.venv` (`fastapi`, `duckdb`, `polars`, `pyarrow`, `numpy`, `scipy`, `numba`, `mcp`, `keyring`, `httpx`, `websockets`, `pytest`).
- **T0.2:** Scaffold monorepo boundaries (`backend/`, `engine-rust/`, `frontend/`, `data/`). Configure `DATA_VAULT_ROOT` (`D:\Manish ALL Code\indian mt\data\vault`, pure ZSTD Parquet).
- **T0.3:** Build & run **Hugging Face 2-Year Parquet Seeder** across all 3 verified datasets (`xxparthparekhxx/indian-stock-market-minute-data` filtered to last 2 years + `Pavan2pk/nse-options-intraday` + `thetrademarkk/india-index-options-1m` 2-year index options) → verify canonical UTC timestamps, integer paise `i64`, and ZSTD Hive-partitioned Parquet (`~10–15 GB`).
- **Exit Gate:** DuckDB queries any NSE equity or NIFTY/BANKNIFTY/SENSEX 1-min option chain over 2 years in `< 100 ms`.

## Phase 1: MVP — Broker Hub, Interactive Charts & Core Python Backtester (~1.5–2 Weeks)
- **T1.1 Broker Adapter Framework + 1-Click Toggle:**
  - Implement `BrokerPort`, DPAPI secret vault, and sliding-window rate governors.
  - Build **Upstox v3 + Plus**, **DhanHQ v2 (incl. Rolling Options)**, and **Angel One SmartAPI** adapters + daily Instrument Master sync.
- **T1.2 Resumable Sequential Downloader & Coverage UI:**
  - Chunked job scheduler (Pause/Resume/Retry) + `features/data-vault` UI with 1-click broker toggle switches, quota meters, and asset/expiry/strike selector.
- **T1.3 Multi-Pane Interactive Chart Terminal (`features/charts`):**
  - Lightweight Charts v5 with Candlesticks + Volume + OI panes, timeframe resampler (`1m/3m/5m/15m/1h/1d`), overlays (EMA/VWAP/Supertrend), and bar-by-bar **Market Replay** mode.
- **T1.4 Python Core Backtest Engine (`backend/app/engine/`):**
  - Vectorized Polars/DuckDB + NumPy/Numba Black-Scholes IV & Delta solver.
  - Core multi-leg execution: ATM/Offset/Closest-Premium/Delta strike selection, leg SL/Target/Trail, combined straddle MTM, Indian statutory cost engine, and `features/backtest-lab` equity curve + trade markers on chart!
- **Exit Gate:** 1-click switch between Upstox/Dhan/Angel downloads missing candles cleanly; 2-year Nifty 9:20 Straddle backtest runs cleanly in Python and plots exact entry/exit arrows on option & spot charts.

## Phase 2: Advanced Options Strategy DAG & Antigravity AI Bridge (~1.5–2 Weeks)
- **T2.1 Advanced Leg State Machine (Python):**
  - Full `Wait & Trade`, `RE-ASAP`, `RE-COST`, `RE-MOMENTUM`, `Re-Execute`, `Move Opposite Leg SL to Cost`, `Lock & Trail Profit`, and indicator conditions (VWAP/ORB/Supertrend/RSI/IV).
- **T2.2 Connected Multi-Strategy DAG (`features/strategy-graph` + Python DAG Runner):**
  - Visual node-and-edge editor connecting multiple strategies (`ON_SL`, `ON_TARGET`, `ON_MTM`, `ON_TIME`, `ON_REGIME`), portfolio blending, and multiprocessing parallel parameter grid sweeps!
- **T2.3 Antigravity IDE ↔ Website AI Copilot Bridge (`indian-mt-mcp` + `features/ai-copilot`):**
  - MCP tools (`search_vault`, `query_market_sql`, `run_backtest`, `run_sweep`, `list_pending_ai_jobs`, `publish_ai_result`).
  - Live WebSocket sync so prompts run in Antigravity IDE push charts, tradebooks, and analytics straight into the Website UI (plus optional direct LLM API slot).
- **Exit Gate:** User can chain Strategy A → Strategy B visually, sweep parameter combinations across CPU cores, and run backtests from either Antigravity IDE or Web AI Drawer with live synced results.

## Phase 3: Dual Execution — Python Execution + Rust Live Execution Daemon (~1.5–2 Weeks)
- **T3.1 Unified Live Feed & Dual-Mode Executor:**
  - Upstox Market Data Feed v3 (WSS + Protobuf) & DhanHQ Binary Marketfeed (`wss://api-feed.dhan.co`).
  - **Python Execution Engine** (Paper Trading + Python-based live execution for easy custom rules) + **Rust Live Execution Daemon (`engine-rust/`)** for ultra-low-latency live order execution, zero-GC tick processing, & Pre-Trade Risk Firewall!
- **T3.2 Live Pre-Trade Risk Firewall (`features/live-execution`):**
  - Real-time live strategy MTM monitor, `PAPER` mode live simulation, 2-step `LIVE` arming, Static IP pre-flight check, atomic Panic Kill Switch (`Ctrl+Shift+K`), and immutable `ORDER_AUDIT_LOG`.
- **T3.3 Deployment & Backup Automation:**
  - Automated end-of-day incremental sync scheduler, daily SQLite WAL snapshots, and optional Docker/Cloud VPS packaging for 24×7 unattended execution.

---

## Top Risks & Mitigations
1. **Rust MSVC Build Setup Friction on Windows:** Verify `rustup` + VS Build Tools in Phase 0 Day 1; keep clean Python interface boundary (`mt_engine`) with deterministic golden-test fixtures.
2. **Upstox Plus Expired F&O Missing `oi`:** Auto-enrich or cross-verify via Dhan Rolling Options (`iv`, `oi`, `spot`) and flag `oi = -1` honestly in charts/backtests (never fabricate OI!).
3. **Live Execution During Volatile Expiry Spikes:** Enforce paper-trade burn-in period + strict daily MTM kill switch + auto-slice quantities below exchange freeze limits.
