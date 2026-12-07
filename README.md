# Indian MT — Quantitative Market Workstation

Local-first Indian Equity & F&O historical data vault, multi-broker ingestion hub, multi-pane charting & replay terminal, modular Python options & DAG backtester, bidirectional Antigravity AI MCP bridge, and dual Paper/Live execution platform.

## Architecture Summary

- **Storage Vault (`data/vault/`)**: ZSTD-compressed Apache Parquet partitioned into:
  - `bars_underlying/` (`asset_class` / `timeframe` / `bucket` / `year`): 1-minute & daily spot/equity OHLCV.
  - `bars_options/` (`underlying` / `timeframe` / `year`): expiry-sorted 1-minute & daily index options OHLCV + OI.
  - Canonical schema stores prices in `Int64` **paise** (`1 INR = 100 paise`) and timestamps in `Int64` **UTC microseconds** (`ts_utc_us`).
- **Query & Control Plane (`backend/`)**:
  - `FastAPI` + `DuckDB` + `Polars` (`1.24.x`) + `SQLite` (WAL mode in `data/state/indian_mt.db`).
  - **Multi-Broker Historical Data Hub** (`app/adapters/brokers/`): plugin registry supporting **Upstox v3 + Plus** (`upstox_v3`), **DhanHQ v2** (`dhan_v2`), **Angel One SmartAPI** (`angel_smartapi`), plus `_template/adapter.py` for additional brokers. Credentials are stored encrypted via OS Keyring (`app/core/secrets.py`).
  - **Python Quantitative Engine (`app/engine/`)**:
    - Pure-Python Black-76/Black-Scholes Greeks & IV solver (`greeks.py`)
    - Statutory NSE/BSE F&O & Equity friction + slippage model (`friction.py`)
    - Technical indicators (`indicators.py`)
    - Multi-leg options & equity backtester (`backtester.py`) supporting ATM/closest-premium/Delta selection, Wait & Trade, SL/Target/Trail, `RE_ASAP`/`RE_COST`/`RE_MOMENTUM`, and connected multi-strategy DAG chaining (`dag_runner.py`).
    - Python Paper / Live Execution with Pre-Trade Risk Firewall & Kill Switch (`live_executor.py`).
- **Live Execution Crate Structure (`engine-rust/`)**:
  - Rust workspace (`crates/mt-core`, `crates/mt-risk`) scoped strictly to live order routing & pre-trade risk enforcement.
  - *Windows Security Note:* On machines with Windows Smart App Control / Application Control (`os error 4551`) blocking unsigned build scripts, use Python execution mode locally (`PAPER` or `PYTHON_LIVE`) and compile `engine-rust/` on Linux/VPS or when unsigned Rust builds are permitted.
- **Terminal Frontend (`frontend/`)**:
  - Feature-sliced React 19 + TypeScript + Vite 6 + TradingView Lightweight Charts v5 terminal (`App.tsx` registry):
    - `Charts & Replay` (`charts`)
    - `Data Vault & Brokers` (`data-vault`)
    - `Strategy Builder` (`strategy-builder`)
    - `Connected DAG` (`strategy-graph`)
    - `Backtest Lab` (`backtest-lab`)
    - `Live Execution` (`live-execution`)
    - Persistent `AI Copilot` drawer synced via SQLite/WebSocket & MCP.
- **Bidirectional AI Bridge (`indian-mt-mcp`)**:
  - `backend/app/mcp_server/server.py` registered in `C:\Users\Vikas\.gemini\config\mcp_config.json` with tools `vault_coverage`, `query_market_sql`, `run_backtest_json`, `list_pending_ai_jobs`, and `publish_ai_result`.

## Directory Layout

- `docs/blueprint/` — System overview, requirements, architecture, ADRs, scalability roadmap, security/ops, roadmap, and design direction (`00-research-dossier.md` through `08-design-direction.md`).
- `docs/superpowers/plans/` — Phased implementation plans and `phase0-ledger.md`.
- `backend/` — FastAPI control plane, DuckDB query engine, HF & broker adapters, Python backtester, tests (`tests/`), and `scripts/seed_vault.py`.
- `frontend/` — Vite + React UI.
- `engine-rust/` — Rust live execution workspace (`mt-core`, `mt-risk`).
- `data/` — Local ZSTD Parquet vault (`vault/`), instrument masters (`masters/`), and SQLite state/checkpoints (`state/`).

## Quick Start

1. **Launch Control Plane & UI**:
   ```powershell
   .\start-indian-mt.ps1
   ```
   Opens FastAPI on `http://127.0.0.1:8000` and Vite React UI on `http://127.0.0.1:5173`.

2. **Re-run or Extend Hugging Face Seed** (resumable via `data/state/seed_checkpoints.json`):
   ```powershell
   cd backend
   ..\.venv\Scripts\python -u scripts\seed_vault.py --years 2 --only all
   ```
   Choices for `--only`: `all`, `equities`, `options`.

3. **Run Backend Tests & Frontend Build**:
   ```powershell
   cd backend
   ..\.venv\Scripts\python -m pytest -v

   cd ..\frontend
   npm run build
   ```

4. **Check Vault Coverage via API**:
   - `GET http://127.0.0.1:8000/api/v1/downloads/vault/coverage`
