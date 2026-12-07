# 01 — Project Overview & Vision

## 1. Problem Statement
Indian retail and systematic traders today face a fragmented, expensive, and rigid ecosystem:
1. **Fragmented Data Silos:** Bulk cash equity data lives in public Hugging Face Parquet dumps, while historical F&O/expired option chains live behind paid broker APIs (**Upstox Plus**, **DhanHQ Rolling Options**, **Angel One SmartAPI**) — each with incompatible schemas, timezone quirks (UTC vs IST), different rate limits, and missing OI/IV fields.
2. **Vendor Lock-In & Slow Cloud Backtesters:** Platforms like StockMock, AlgoTest, and QuantMan charge recurring subscription credits, hide raw minute-by-minute candle/OI charts alongside trade entries, lack true **cross-strategy event chaining (DAGs)**, and don't let traders inspect or extend the execution engine with custom Rust/Python logic or AI copilots.
3. **Painful Path from Backtest → Live:** Most platforms force traders to rewrite or manually rebuild strategies when switching data providers, brokers, or moving from historical simulation to paper/live execution.

## 2. Product Vision (`Indian MT` — Modular Quantitative Research, Backtesting & Execution Terminal)
Build a **local-first, modular, institutional-grade Indian Market Workstation** powered by:
- A **Unified Multi-Source Data Vault** (one-click Hugging Face bulk ingestion + 1-click toggleable broker connectors for Upstox v3/Plus, DhanHQ v2, and Angel One SmartAPI) storing normalized, sequence-verified OHLCV + OI + IV data in scalable Parquet/DuckDB storage.
- An **Ultra-Fast Rust Backtest & Greeks VM** executing complex **multi-leg option selling/buying strategies, combined straddles, delta-based selection, wait-and-trade, re-entries, trailing SL, AND connected multi-strategy DAGs** in milliseconds.
- A **Bespoke, TradingView-grade Interactive Terminal** (`React` + `Lightweight Charts v5`) with multi-pane Candlesticks + Volume + OI, trade entry/exit overlays, strategy graph builder, and live broker toggle switches.
- An **AI Copilot Bridge** connecting the website UI directly with **Antigravity IDE** (via MCP + shared local queue) so prompts typed in either Antigravity or the web terminal run backtests and render interactive charts/results seamlessly.
- A **Risk-Guarded Live Execution Engine** (Paper Trading by default → guarded Live Execution across Upstox v3 / Dhan Super Orders / Angel One).

## 3. Target Personas
1. **Primary User (Systematic Options & Equity Trader / Builder):** Runs custom intraday/positional multi-leg option selling & directional strategies across NIFTY, BANKNIFTY, SENSEX, FINNIFTY, and NSE F&O stocks; wants full data ownership, instant backtests, visual charts, and painless extensibility.
2. **AI-Assisted Quant Workflow (Antigravity + Trader):** Iterates on strategy hypotheses via natural-language prompts inside Antigravity IDE or the Web AI Drawer, inspects anomalies on minute charts, and ships new features via isolated modules without touching core code.
3. **Future Power/Multi-Account Expansion:** Can later deploy the exact same modular core to a cloud VPS/SaaS for 24×7 unattended live execution with static IP compliance.

## 4. Explicit Goals & Non-Goals

### Goals
- **G1 — Zero-Friction 2-Year Historical Data Seed:** Stream-download last 2 years of NSE equities/indices (from Hugging Face `xxparthparekhxx/indian-stock-market-minute-data`) + index/stock options (`Pavan2pk/nse-options-intraday` & `thetrademarkk/india-index-options-1m`) into a clean, queryable Parquet/DuckDB vault.
- **G2 — 1-Click Broker Toggle & Sequence-Clean Historical Downloader:** Switch cleanly between Upstox v3/Plus, DhanHQ v2, and Angel One SmartAPI; download equities, futures, and expired/active options sequentially with rate-limit safety, resume-on-interrupt, and live-market-identical candle ordering.
- **G3 — Institutional Options & Multi-Strategy DAG Backtester (Rust):** Support combined straddles, dynamic Delta/IV selection, premium-closest legs, per-leg custom rules (SL, Target, Trail, Wait&Trade, Re-entry, Re-execute), combined MTM controls, and **chaining multiple strategies together OR running them independently**.
- **G4 — High-FPS Interactive Charting & Analytics:** Multi-pane TradingView Lightweight Charts (Price + Volume + OI + Indicators + Trade Markers) for any stock, future, or option contract.
- **G5 — AI Copilot Bridge:** Bidirectional Antigravity IDE ↔ Web UI bridge via MCP + WebSocket job bus.
- **G6 — Feature-Plug Architecture:** Adding any new broker, indicator, strategy block, or UI module requires adding only that isolated module — never rewriting existing core screens.

### Non-Goals (For Initial Releases)
- **NG1:** High-frequency tick-to-wire co-location (<1ms HFT) — retail broker APIs operate over public internet/REST/WSS; sub-50ms local processing is our target.
- **NG2:** Building a multi-tenant public SaaS billing/auth system in MVP (designed cleanly so auth/tenancy slots in at v2 without core rewrites).
- **NG3:** Auto-trading live capital without explicit paper validation, pre-trade risk limits, and SEBI static-IP checks.

## 5. Measurable Success Metrics
- **Data Ingestion:** Full 2-year NSE Equity + Index Options seed stored locally cleanly in `< 15 GB` compressed Parquet; symbol/date range query latency `< 100 ms` via DuckDB.
- **Downloader Reliability:** Zero `429` ban lockouts across Upstox/Dhan/Angel One thanks to multi-window token buckets; 100% resumable download checkpoints.
- **Backtest Performance:** 2-year 1-min multi-leg Index Option strategy (with dynamic Delta/IV + Re-entry + Trailing SL + Statutory Charges) completes in **`< 500 ms`** in Rust release build.
- **UI Responsiveness:** 60 FPS pan/zoom on 50,000+ 1-minute candles with simultaneous Volume + OI panes.
- **Modularity Test:** Adding a 4th broker (e.g., Zerodha Kite) touches **0** files outside `adapters/brokers/kite/` and 1 registry entry.
