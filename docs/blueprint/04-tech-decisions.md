# 04 — Architecture Decision Records (ADRs)

---

## ADR-001: Parquet (ZSTD) + Embedded DuckDB over ClickHouse / TimescaleDB for Local Storage
- **Context:** We need to store ~1B+ historical 1-min rows across 3,182 NSE stocks + multiple years of F&O option chains on a single Windows workstation (16 GB RAM, 12 threads, `D:` 46.5 GB free, `C:` 167 GB free) with sub-100ms queries and fast bulk seeding from Hugging Face.
- **Options Considered:**
  1. **ClickHouse (Docker/Server):** Best-in-class distributed OLAP, but adds Docker/WSL2 RAM tax (4–6 GB idle on 16 GB machine) and MergeTree ops complexity.
  2. **TimescaleDB (PostgreSQL):** Great relational+time-series hybrid, but slower bulk analytical scans on unindexed option chains and heavier storage footprint than ZSTD Parquet.
  3. **Hive-Partitioned Apache Parquet (ZSTD) + Embedded DuckDB (+ SQLite WAL for app state):** Runs zero-server in-process, queries Parquet natively with predicate pushdown & HTTPFS range reads directly from Hugging Face, and shares **zero-copy Apache Arrow** buffers with Rust.
- **Decision:** Choose **Option 3 (Parquet ZSTD + Embedded DuckDB + SQLite WAL)**.
- **Trade-offs:** DuckDB is single-writer, so live concurrent tick writes cannot go straight to DuckDB concurrently with heavy reads. Mitigated cleanly by buffering live ticks in a Rust ring buffer and flushing minute bars atomically into micro-Parquet files / DuckDB staging.
- **Revisit Trigger:** Migrate analytical store behind `MarketDataRepository` interface to **ClickHouse + S3/R2** when concurrent users > 10 OR dataset exceeds 500 GB / multi-TB tick-by-tick orderbook data.

---

## ADR-002: Python Core (FastAPI + DuckDB + Polars + Numba) + Dedicated Rust Live Execution Engine
- **Context:** The user prefers keeping all research, data vault ingestion, charting, historical backtesting, AI copilot bridging, and optional Python execution in **Python** (for maximum iteration speed, inspectability, and seamless Antigravity/AI collaboration), while reserving **Rust** strictly for **Live Execution** where deterministic low-latency tick handling, zero-GC pauses, and rock-solid risk guards matter most.
- **Options Considered:**
  1. **Rust for everything (Backtest + Live):** Fast sweeps, but adds PyO3/maturin compile friction every time you tweak a custom backtest rule or AI-generated strategy block.
  2. **Python for everything (Backtest + Live):** Easy to modify, but Python GC pauses and GIL contention can cause jitter under bursty 09:15/expiry live WebSocket feeds and multi-leg order slicing.
  3. **Python Research/Backtest/Execution + Rust Dedicated Live Execution Service (`mt-live-exec`):** Python (`DuckDB + Polars + NumPy/Numba`) powers 100% of Data Vault, Charts, Multi-Leg/DAG Backtesting, AI MCP Bridge, and Python-mode execution; **Rust** powers the dedicated **Live Execution Daemon** (WSS Protobuf/Binary marketfeed receiver, atomic order router, Pre-Trade Risk Firewall, & Panic Kill Switch) sharing the exact same canonical JSON strategy schema!
- **Decision:** Choose **Option 3 (Python Everything + Rust Strictly for Live Execution, with Python Execution Parity)**.
- **Trade-offs:** Strategy evaluator contract must stay strictly schema-aligned between Python Backtester (`backend/app/engine/`) and Rust Live Executor (`engine-rust/`). Mitigated with shared JSON Schema golden test vectors run in both Python (`pytest`) and Rust (`cargo test`).
- **Revisit Trigger:** Only compile hot backtest inner loops to Rust/Cython if a massive 10,000-combo optimization sweep ever bottlenecks Python + Numba/Polars.

---

## ADR-003: Dual-Source Data Strategy (Hugging Face Seed + Broker Delta Sync)
- **Context:** Upstox Plus enforces a strict **2,000 requests per 30-minute** limit (`429 UDAPI10005`). Downloading 2 years of 1-min candles for 3,182 NSE stocks (1 month/call = 76,368 API calls) would take **19+ hours** via Upstox alone! Meanwhile, Hugging Face already hosts clean Upstox-sourced NSE equity (`xxparthparekhxx/indian-stock-market-minute-data`) and index options (`Pavan2pk/nse-options-intraday`, `thetrademarkk/india-index-options-1m`) in Parquet.
- **Decision:** Seed historical baselines via Hugging Face HTTP range-pushdown in minutes, then run **Multi-Broker Adapter Sync** (`Upstox v3/Plus`, `DhanHQ v2 Rolling Options`, `Angel One SmartAPI`) strictly for post-cutoff delta days, missing F&O contracts, futures, and OI/IV enrichment.
- **Trade-offs:** Third-party HF datasets carry minor quirks (e.g., Upstox-sourced options missing `oi`; `trademarkk` CC-BY-NC-4.0 non-commercial license). Mitigated by tagging every bar with `source` and providing a 1-click **"Verify / Backfill via Official Broker API"** button for critical backtest dates.
- **Revisit Trigger:** If commercial redistribution/SaaS launch occurs, exclude `cc-by-nc-4.0` datasets and source 100% directly from licensed vendor/exchange feeds.

---

## ADR-004: Canonical Integer Paise (`i64`) + UTC Microseconds (`i64`) Inside Engine
- **Context:** Floating-point arithmetic (`0.1 + 0.2 != 0.3`) corrupts P&L, trailing SL triggers, and GST/STT rounding across 10,000+ trades; mixed UTC/IST timestamps cause off-by-5:30 candle misalignment between HF cash (`UTC`) and HF options (`IST`).
- **Decision:** Convert all prices/strikes/MTM to **integer paise (`i64`)** and all timestamps to **UTC epoch microseconds (`i64`)** at ingestion boundary; convert to `IST` and formatted `₹` strictly in the presentation layer.
- **Trade-offs:** Requires explicit `× 100` / `÷ 100` marshaling at adapters. Zero precision bugs anywhere in backtesting or order sizing.
- **Revisit Trigger:** Never — permanent financial engineering invariant.

---

## ADR-005: TradingView Lightweight Charts v5 (Multi-Pane) + Feature-Sliced Frontend
- **Context:** Need 60 FPS interactive Candlesticks + Volume + OI + custom indicators + trade replay markers on 50,000+ bars while keeping UI features strictly decoupled.
- **Decision:** Use **Lightweight Charts v5** (native multi-pane HTML5 canvas with `.update()` streaming) wrapped inside `features/charts/`, with React state kept strictly outside the canvas render loop via `useRef`, organized using **Feature-Sliced Design (FSD)**.
- **Trade-offs:** Drawing tools (trendlines/fibs) require small custom Lightweight Charts v5 canvas plugins (`ISeriesPrimitive`) rather than bundled paid TradingView Charting Library.
- **Revisit Trigger:** Only if full proprietary TradingView PineScript compatibility becomes a requirement (would swap only the internal canvas adapter inside `features/charts/`).

---

## ADR-006: Website ↔ Antigravity IDE AI Bridge via Local MCP Server (`indian-mt-mcp`)
- **Context:** User wants to prompt AI inside Antigravity IDE by default (zero extra LLM API cost) AND also trigger/view AI backtests inside the Website UI seamlessly.
- **Decision:** Run an embedded **MCP Server (`indian-mt-mcp`)** over the shared SQLite `AI_JOBS` queue + WebSocket event bus, plus a pluggable `CopilotPort` interface for optional direct Gemini/Claude API keys later.
- **Trade-offs:** In local Antigravity mode, prompts typed in the Website queue wait for Antigravity IDE execution (or an optional API key auto-executes them immediately).
- **Revisit Trigger:** When deploying remotely to cloud without local Antigravity IDE, toggle `CopilotAdapter` to API-key mode (`gemini-api` / `claude-api`).
