# Phase 1: Broker Hub, Multi-Pane Terminal & Python Core Backtester Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build the modular FastAPI + SQLite WAL control plane, 1-click toggleable broker adapters (Upstox v3/Plus, DhanHQ v2 Rolling Options, Angel One SmartAPI), resumable sequential historical downloader, Python vectorized/stateful Options Backtest Engine (with Black-Scholes IV/Delta + Indian statutory fees), and Feature-Sliced React + Lightweight Charts v5 terminal.

**Architecture:** Hexagonal Modular Monolith in Python (`backend/app/ports/` + `adapters/` + `engine/` + `api/v1/`) reading/writing our canonical ZSTD Parquet Vault via DuckDB and state via SQLite WAL; paired with a Feature-Sliced React + TypeScript frontend (`frontend/src/features/*`) communicating over REST + WebSocket.

**Spec:** [02-requirements.md](../../blueprint/02-requirements.md), [03-architecture.md](../../blueprint/03-architecture.md), [08-design-direction.md](../../blueprint/08-design-direction.md)

## Global Constraints
- All engine prices/MTM strictly in integer paise (`i64`), timestamps in UTC microseconds (`i64`), rendered in `IST` (`Asia/Kolkata`) and `₹` in UI.
- Broker credentials stored ONLY in Windows DPAPI / `keyring` (never plaintext in SQLite or logs).
- Sliding-window rate governors mandatory for Upstox (`50/s, 500/m, 2000/30m`), Dhan (`5/s, 100k/day`), and Angel One (`429` exponential backoff).
- Zero-duplication plugin structure: each broker lives exclusively inside `backend/app/adapters/brokers/<name>/` and each UI feature inside `frontend/src/features/<name>/`.

---

### Task 1: Core Infrastructure (DPAPI Vault, SQLite WAL State, Multi-Window Rate Governor, BrokerPort)
- Files: `backend/app/core/secrets.py`, `backend/app/core/rate_limiter.py`, `backend/app/adapters/storage/sqlite_state.py`, `backend/app/ports/broker_port.py`
- Tests: `backend/tests/test_rate_limiter.py`, `backend/tests/test_sqlite_state.py`
- Verify: `SlidingWindowGovernor` enforces `2000/30m` without deadlock; SQLite WAL persists & resumes download checkpoints cleanly.

### Task 2: Broker Plugins (`upstox_v3`, `dhan_v2`, `angel_smartapi`, `_template`)
- Files: `backend/app/adapters/brokers/registry.py`, `upstox_v3/adapter.py`, `dhan_v2/adapter.py`, `angel_smartapi/adapter.py`
- Tests: `backend/tests/test_broker_adapters.py` (with `httpx.MockTransport` golden fixtures for Upstox v3 + Expired Instruments, DhanHQ v2 Rolling Options, Angel One `getCandleData`)
- Verify: All 3 adapters normalize responses identically to canonical `bars_underlying` / `bars_options` schemas.

### Task 3: Resumable Ingestion Service & FastAPI REST/WS Endpoints
- Files: `backend/app/services/ingestion_svc.py`, `chart_svc.py`, `backend/app/api/v1/{brokers,downloads,market}.py`, `backend/app/main.py`
- Tests: `backend/tests/test_api_vault_and_charts.py` (FastAPI `TestClient`)
- Verify: 1-click toggle persists active broker, chunked download jobs support pause/resume, `/market/candles` serves resampled OHLCV+OI + indicators.

### Task 4: Python Backtest Core (Greeks IV/Delta, Indian Friction, Multi-Leg & Combined Straddle VM)
- Files: `backend/app/engine/{greeks,friction,indicators,backtester}.py`, `backend/app/api/v1/backtests.py`
- Tests: `backend/tests/test_greeks.py`, `backend/tests/test_friction.py`, `backend/tests/test_backtester.py`
- Verify: Exact statutory fee math (`0.15%` sell STT, `0.035%` NSE txn, `0.003%` stamp, `18%` GST on brk+exch+sebi), Black-Scholes IV/Delta accuracy `< 1e-4`, deterministic multi-leg + combined straddle backtest against real Parquet vault data.

### Task 5: Feature-Sliced React Terminal ("Dalal Precision Terminal")
- Files: `frontend/` (`AppShell`, `FeatureRegistry`, `features/data-vault`, `features/charts` with Lightweight Charts v5 multi-pane + Replay, `features/strategy-builder`, `features/backtest-lab`)
- Verify: `npm run build`, Playwright/UI render check of multi-pane Candlesticks + Volume + OI, 1-click broker toggle switches, and backtest markers on chart.
