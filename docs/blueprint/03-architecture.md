# 03 — System Architecture (Hexagonal Modular Monolith + Rust Core)

> **Core Principle:** Build a **clean, plugin-oriented Modular Monolith** with strict Hexagonal boundaries (`Ports & Adapters`), **Python (`FastAPI` + `DuckDB` + `Polars` + `NumPy`/`Numba`)** powering data ingestion, charting, historical backtesting, AI MCP bridging, and Python execution parity, paired with a dedicated **Rust (`engine-rust/`) Live Execution & Risk Firewall** service for low-latency live market feeds, order routing, and atomic kill-switch safety — plus a **Feature-Sliced React Terminal** so adding any broker, dataset, strategy block, or UI page requires adding only one isolated plugin module.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend Terminal (React + TypeScript + FSD Plugins)"]
        Shell["AppShell & Feature Registry"]
        FData["features/data-vault (HF & Broker Toggles)"]
        FChart["features/charts (Lightweight Charts v5 Multi-Pane)"]
        FStrat["features/strategy-builder (Multi-Leg & DAG Editor)"]
        FBt["features/backtest-lab (Results, Greeks, Heatmaps)"]
        FLive["features/live-execution (Paper / Live & Kill Switch)"]
        FAI["features/ai-copilot (Prompt Drawer + Live Job Feed)"]
        Shell --> FData & FChart & FStrat & FBt & FLive & FAI
    end

    subgraph API["Control Plane (FastAPI + WebSocket Bus + Plugin Registry)"]
        Gateway["REST + WS Router (/api/v1/*)"]
        IngestSvc["Ingestion & Download Scheduler"]
        BrokerHub["Broker Adapter Registry (1-Click Switch)"]
        StrategySvc["Strategy & DAG Compiler"]
        ExecSvc["Paper / Live Execution Coordinator"]
        AIBridge["AI Job Queue & WebSocket Broadcaster"]
        MCP["MCP Server (indian-mt-mcp for Antigravity IDE)"]
    end

    subgraph PyEngine["Python Backtest & Research Engine (Polars + Numba + SciPy)"]
        VM["Multi-Leg + DAG Strategy State Machine"]
        Greeks["Black-Scholes IV & Delta Solver"]
        Friction["Indian Statutory Tax & Slippage Engine"]
        PyExec["Python Paper & Live Execution Parity"]
        VM --> Greeks --> Friction
    end

    subgraph RustLive["Rust Live Execution Daemon (engine-rust, Strictly Live Exec)"]
        WssFeed["Zero-GC WSS Protobuf/Binary Tick Receiver"]
        RiskGuard["Pre-Trade Risk Firewall & Panic Kill Switch"]
        OrderRouter["Atomic Order Slicer & Idempotent Router"]
        WssFeed --> RiskGuard --> OrderRouter
    end

    subgraph Storage["Data & State Layer"]
        Parquet[("Hive-Partitioned Parquet Vault (ZSTD)\nEquities, Futures, Options, Indices")]
        DuckDB[("Embedded DuckDB\nVectorized SQL + HTTPFS")]
        SQLite[("SQLite WAL\nJobs, Strategies, Audit Logs, AI Queue")]
        Vault["Windows DPAPI / Keyring Secret Store"]
    end

    subgraph External["External Providers"]
        HF["Hugging Face Parquet Datasets"]
        Upstox["Upstox v3 + Plus API / WSS Protobuf"]
        Dhan["DhanHQ v2 + Rolling Options / WSS Binary"]
        Angel["Angel One SmartAPI / WSS 2.0"]
        AGY["Antigravity IDE Agent"]
    end

    UI <-->|"REST + Live WS"| Gateway
    Gateway --> IngestSvc & StrategySvc & ExecSvc & AIBridge
    IngestSvc --> BrokerHub
    BrokerHub <-->|"Token-Bucket Rate Governors"| Upstox & Dhan & Angel
    IngestSvc <-->|"HTTP Range Predicate Pushdown"| HF
    IngestSvc --> Parquet
    DuckDB <--> Parquet
    StrategySvc -->|"DuckDB Arrow Batches"| PyEngine
    ExecSvc -->|"Mode: Python"| PyExec
    ExecSvc -->|"Mode: Rust Live (Recommended)"| RustLive
    PyExec --> BrokerHub
    OrderRouter --> Upstox & Dhan & Angel
    Gateway --> SQLite
    BrokerHub --> Vault
    AGY <-->|"MCP Tools"| MCP
    MCP <--> AIBridge
    MCP <--> PyEngine
    MCP <--> DuckDB
```

---

## 2. Critical Sequence Flows

### Flow A: Fast 2-Year Data Seed + Incremental Broker Sync

```mermaid
sequenceDiagram
    actor User
    participant UI as Data Vault UI
    participant API as FastAPI Ingestion Service
    participant Duck as Embedded DuckDB (httpfs)
    participant Broker as Active Broker Adapter (Upstox/Dhan/Angel)
    participant Vault as Parquet Vault + SQLite

    User->>UI: Click "Seed 2Y NSE Data" (Hugging Face)
    UI->>API: POST /api/v1/downloads/seed-hf {years: 2, datasets: [...]}
    API->>Vault: Create DownloadJob (RUNNING) in SQLite
    API->>Duck: Stream Parquet with WHERE timestamp >= cutoff (HTTP Range Pushdown)
    Duck-->>API: Batched Arrow streams (UTC normalized, sorted)
    API->>Vault: Write ZSTD Hive-Partitioned Parquet + Update Coverage Catalog
    API-->>UI: WS Progress Events (rows/sec, MB, ETA)

    User->>UI: Toggle "DhanHQ" ON -> Select NIFTY Options -> Click "Start Download"
    UI->>API: POST /api/v1/downloads/broker {broker: "dhan", asset: "OPTIDX", ...}
    API->>Broker: Enqueue chunked date windows inside Sliding-Window Rate Limiter
    Broker-->>API: Raw JSON/Candles (chunked 90d or 1m)
    API->>API: Normalize to Canonical Schema (UTC i64 + Paise i64 + Monotonic Sort)
    API->>Vault: Upsert & Merge-Dedup into Parquet Partition
    API-->>UI: WS Job Completed -> Chart Ready
```

### Flow B: Connected Multi-Strategy & Multi-Leg Backtest (Python Engine)

```mermaid
sequenceDiagram
    actor Trader
    participant UI as Strategy Lab UI
    participant API as FastAPI + DuckDB
    participant Py as Python Engine (Polars + Numba)

    Trader->>UI: Configure Strategy DAG (S1 Straddle -> on SL -> S2 Trend Buyer)
    UI->>API: POST /api/v1/backtests/run {dag_spec, date_range, friction_profile}
    API->>API: Query DuckDB for Spot + Option Chain Polars/Arrow Tables
    API->>Py: run_dag_backtest(spot_df, options_df, dag_spec_json)
    loop Per Minute Bar (09:15 to 15:30 IST)
        Py->>Py: Resolve Strikes (ATM / Closest Premium / Solve BS Delta)
        Py->>Py: Evaluate Leg State (Wait&Trade, SL, Target, Trail, Re-Entry)
        Py->>Py: Evaluate Combined Straddle MTM & DAG Transition Edges
    end
    Py->>Py: Compute Statutory Fees (STT, Exch, Stamp, SEBI, GST) + Drawdown + Ratios
    Py-->>API: BacktestResult (Trades, Minute Equity Curve, Heatmaps, Metrics)
    API-->>UI: Render Metrics + Multi-Pane Chart Entry/Exit Markers
```

### Flow C: Website ↔ Antigravity IDE AI Copilot Bridge

```mermaid
sequenceDiagram
    actor User
    participant Web as Web AI Drawer
    participant Bus as Local AI Job Queue (SQLite + WS)
    participant AGY as Antigravity IDE
    participant MCP as indian-mt-mcp Server

    User->>Web: Type prompt ("Backtest BankNifty 9:20 straddle 20% SL + trail")
    Web->>Bus: POST /api/v1/ai/jobs {prompt, context_strategy_id}
    Bus-->>AGY: Exposed in MCP tool `list_pending_ai_jobs` (and UI clipboard badge)
    User->>AGY: Tells Antigravity (or Antigravity picks up pending job)
    AGY->>MCP: `run_backtest(...)` / `query_market_sql(...)` / `publish_ai_result(job_id, ...)`
    MCP->>Bus: Store result + insight markdown + trade IDs
    Bus-->>Web: WS push `ai_job_completed` -> Web UI updates chart & results live!
```

---

## 3. Canonical Data Model & Storage Schemas

### 3.1 Analytical Storage: Hive-Partitioned Parquet Vault (`D:\Manish ALL Code\indian mt\data\vault\`)
All market data — whether from **Hugging Face**, **Upstox v3**, **DhanHQ v2**, or **Angel One** — is normalized into **two canonical schemas** before hitting disk:

#### Table 1: `bars_underlying` (Equities, Indices, Futures 1-min & 1-day)
Partition path: `vault/bars_underlying/segment={NSE_EQ|NSE_INDEX|NSE_FO|BSE_EQ}/year={YYYY}/symbol={SYMBOL}.parquet`
*(Note: For cash equities with 3,182 symbols, bucket by prefix `bucket={A-C|D-G|...}` + `year={YYYY}` sorted by `(symbol, ts_utc_us)` to avoid 30,000 tiny files while preserving DuckDB min/max row-group pruning!)*

| Column | Arrow/Parquet Type | Notes |
| :--- | :--- | :--- |
| `symbol` | `STRING` (dict-encoded) | Canonical symbol (`RELIANCE`, `NIFTY`, `NIFTY25DECFUT`) |
| `exchange` | `STRING` | `NSE` / `BSE` / `MCX` |
| `segment` | `STRING` | `NSE_EQ`, `NSE_INDEX`, `NSE_FO`, `BSE_EQ`, `BSE_FO` |
| `timeframe` | `STRING` | `1m` or `1d` (higher TFs like `3m/5m/15m/1h` derived vectorized on-the-fly in DuckDB/Rust!) |
| `ts_utc_us` | `INT64` (Timestamp µs UTC) | Always candle **open** timestamp in UTC |
| `open_paise` | `INT64` | Exact price × 100 (₹2450.35 → `245035`, zero float rounding!) |
| `high_paise` | `INT64` | Exact price × 100 |
| `low_paise` | `INT64` | Exact price × 100 |
| `close_paise` | `INT64` | Exact price × 100 |
| `volume` | `INT64` | Contracts/shares traded |
| `oi` | `INT64` | Open Interest (`0` for cash equity) |
| `is_adjusted` | `BOOLEAN` | `true` for split/bonus-adjusted equity bars |
| `source` | `STRING` | `hf_parth` / `upstox_v3` / `dhan_v2` / `angel_v1` |

#### Table 2: `bars_options` (Active & Expired Options 1-min & 1-day)
Partition path: `vault/bars_options/underlying={NIFTY|BANKNIFTY|SENSEX|STK}/year={YYYY}/expiry={YYYY-MM-DD}.parquet`

| Column | Arrow/Parquet Type | Notes |
| :--- | :--- | :--- |
| `underlying` | `STRING` | `NIFTY`, `BANKNIFTY`, `SENSEX`, `RELIANCE`, etc. |
| `expiry` | `DATE32` | Contract expiry date |
| `strike_paise` | `INT64` | Strike × 100 (`2400000` for 24,000) |
| `option_type` | `INT8` | `1 = CE`, `-1 = PE` (ultra-compact for Rust filtering!) |
| `ts_utc_us` | `INT64` | Candle open timestamp in UTC |
| `open_paise`..`close_paise` | `INT64` | Exact option premium in paise |
| `volume` | `INT64` | Contracts traded |
| `oi` | `INT64` | Open Interest (`-1` if source lacked OI e.g. Upstox expired) |
| `iv_bps` | `INT32` | Implied Volatility in basis points (`1425` = `14.25%`), `-1` if computed lazily |
| `spot_paise` | `INT64` | Underlying spot at candle close (when provided or joined) |
| `source` | `STRING` | `hf_pavan` / `hf_trademarkk` / `upstox_expired` / `dhan_rolling` |

### 3.2 Transactional Metadata DB (SQLite WAL — `data/state/indian_mt.db`)

```mermaid
erDiagram
    BROKER_PROFILES ||--o{ DOWNLOAD_JOBS : executes
    BROKER_PROFILES ||--o{ LIVE_SESSIONS : binds
    STRATEGIES ||--o{ STRATEGY_DAGS : composed_in
    STRATEGY_DAGS ||--o{ BACKTEST_RUNS : runs
    BACKTEST_RUNS ||--o{ BACKTEST_TRADES : produces
    LIVE_SESSIONS ||--o{ ORDER_AUDIT_LOG : records
    AI_JOBS ||--o| BACKTEST_RUNS : triggers

    BROKER_PROFILES {
        string id PK
        string provider "upstox|dhan|angel"
        string label
        bool is_active_data_source
        bool is_active_exec_source
        string auth_status
        datetime token_expires_at
    }
    DOWNLOAD_JOBS {
        string id PK
        string source "hf|upstox|dhan|angel"
        string spec_json
        string status "PENDING|RUNNING|PAUSED|DONE|FAILED"
        int completed_chunks
        int total_chunks
        int rows_written
        string checkpoint_json
    }
    STRATEGIES {
        string id PK
        string name
        int version
        string spec_json
        datetime updated_at
    }
    STRATEGY_DAGS {
        string id PK
        string name
        string dag_json
    }
    BACKTEST_RUNS {
        string id PK
        string dag_id FK
        string metrics_json
        string parquet_trades_path
        int duration_ms
    }
    ORDER_AUDIT_LOG {
        string id PK
        string session_id FK
        string client_order_id UK
        string mode "PAPER|LIVE"
        string payload_json
        string broker_resp_json
        datetime created_at
    }
    AI_JOBS {
        string id PK
        string prompt
        string status "QUEUED|RUNNING|DONE|FAILED"
        string run_id FK
        string summary_md
    }
```

---

## 4. Core REST & WebSocket API Contracts (`/api/v1`)

| Group | Endpoint | Purpose |
| :--- | :--- | :--- |
| **Brokers** | `GET /brokers` | List adapters + status + daily/30m quota gauges |
| | `POST /brokers/{id}/toggle` | 1-click toggle active data/execution broker |
| | `POST /brokers/{id}/credentials` | Save encrypted keys/tokens into Windows DPAPI/Keyring |
| **Data Vault** | `POST /downloads/seed-hf` | Launch HF 2-year NSE equity / options Parquet stream job |
| | `POST /downloads/broker` | Launch sequence-clean historical download from toggled broker |
| | `POST /downloads/{job_id}/pause` / `resume` | Pause or resume chunked downloads cleanly |
| | `GET /vault/coverage` | Coverage heatmap (symbols, date range, F&O expiries, disk usage) |
| **Charts** | `GET /market/search?q=NIFTY` | Fast symbol/expiry/strike autocomplete from Instrument Master |
| | `GET /market/candles` | Query DuckDB for OHLCV + OI + derived TF (`1m`..`1d`) + indicators |
| | `WS /ws/stream` | Unified live tick stream, download job progress, & AI job push |
| **Strategies** | `GET/POST/PUT /strategies` | CRUD versioned multi-leg strategy JSON definitions |
| | `GET/POST/PUT /dags` | CRUD connected multi-strategy DAG definitions |
| **Backtester** | `POST /backtests/run` | Execute single strategy, multi-leg portfolio, or chained DAG in Python engine |
| | `POST /backtests/sweep` | Multiprocessing parallel parameter grid sweep (e.g. SL 15%..50%) |
| | `GET /backtests/{run_id}` | Fetch summary metrics, equity curve, drawdowns, & paginated tradebook |
| **Execution** | `POST /execution/start` | Start strategy/DAG in `PAPER` (Python), `LIVE_PYTHON`, or `LIVE_RUST` |
| | `POST /execution/kill-switch` | Immediate atomic square-off + cancel all open orders |
| **AI Bridge** | `POST /ai/jobs` | Submit prompt from Web AI Drawer into Antigravity MCP queue |
| | `GET /ai/jobs/{id}` | Fetch status, markdown insights, & linked `run_id` |

---

## 5. Modular Plugin & Feature-Sliced Folder Structure

```text
d:\Manish ALL Code\indian mt\
├── docs\blueprint\                  # Architecture & design blueprints (this suite)
├── data\                            # Local vault (configurable path, default D:\)
│   ├── vault\bars_underlying\       # ZSTD Hive-partitioned equities/indices/futures
│   ├── vault\bars_options\          # ZSTD Hive-partitioned options (expiry-partitioned)
│   ├── masters\                     # Daily Upstox/Dhan/Angel instrument masters
│   └── state\indian_mt.db           # SQLite WAL metadata, jobs, audit log, AI queue
├── backend\                         # FastAPI Hexagonal Modular Monolith (Python 3.13)
│   ├── pyproject.toml
│   └── app\
│       ├── main.py                  # App factory, plugin autodiscovery, WS hub
│       ├── core\                    # Config, DPAPI secrets, RateLimiters, EventBus
│       ├── ports\                   # Abstract protocols (BrokerPort, DatasetPort, CopilotPort)
│       ├── engine\                  # Python Backtester, BS IV/Delta, Friction, DAG & Python Exec
│       ├── adapters\
│       │   ├── brokers\             # PLUGINS: upstox_v3/, dhan_v2/, angel_smartapi/, _template/
│       │   ├── datasets\            # PLUGINS: hf_equities/, hf_options/, nse_bhavcopy/
│       │   ├── storage\             # duckdb_parquet_repo.py, sqlite_state_repo.py
│       │   └── copilot\             # antigravity_mcp_bridge.py, llm_api_adapter.py
│       ├── services\                # ingestion_svc.py, chart_svc.py, backtest_svc.py, exec_svc.py
│       ├── api\v1\                  # Clean REST & WebSocket endpoints per domain
│       └── mcp_server\              # `indian-mt-mcp` stdio/SSE server for Antigravity IDE
├── engine-rust\                     # Dedicated Rust Live Execution & Risk Daemon (Phase 3)
│   ├── Cargo.toml
│   └── crates\
│       ├── mt-core\                 # Canonical types (Paise i64, TimestampUs, OptionSide)
│       ├── mt-risk\                 # Pre-Trade Risk Firewall & Atomic Panic Kill Switch
│       ├── mt-feed\                 # Zero-GC WSS Protobuf/Binary tick receiver
│       └── mt-live-exec\            # Low-latency live order slicer & broker execution daemon
└── frontend\                        # React + Vite + TypeScript (Feature-Sliced Design)
    ├── package.json
    └── src\
        ├── app\                     # AppShell, Router, Theme tokens, FeatureRegistry
        ├── shared\                  # Design-system primitives, WS client, INR formatters
        └── features\                # ISOLATED FEATURE MODULES (Zero cross-feature coupling!)
            ├── data-vault\          # HF Bulk Seed + 1-click Broker Toggles + Download Queue
            ├── charts\              # Lightweight Charts v5 Multi-Pane + Indicators + Replay
            ├── strategy-builder\    # Multi-Leg, Combined Straddle, Delta, Re-Entry, Wait&Trade
            ├── strategy-graph\      # Visual Connected Multi-Strategy DAG Editor
            ├── backtest-lab\        # Equity curve, P&L heatmaps, Tradebook, Parameter Sweeps
            ├── live-execution\      # Paper/Live switch, Risk Limits, MTM Monitor, Kill Switch
            └── ai-copilot\          # In-App AI Drawer synced live with Antigravity IDE
```

### How Feature Isolation Works (Zero Full-App Rewrites)
- **Want to add Zerodha Kite or Fyers?** Copy `backend/app/adapters/brokers/_template/` → `kite/`, implement `fetch_candles`, `fetch_expired`, `stream_ticks`, `place_order`, and register `@register_broker("kite")`. Frontend auto-renders the new toggle card from `GET /api/v1/brokers`!
- **Want to add a new UI tool (e.g. Option Payoff Simulator or Scanner)?** Drop a folder in `frontend/src/features/scanner/` and export one `FeatureManifest` object into `app/featureRegistry.ts`. Zero edits to Charts, Strategy Builder, or Data Vault!
