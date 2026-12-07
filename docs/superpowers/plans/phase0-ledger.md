# Phase 0-2 Execution Ledger

- Plan: `docs/superpowers/plans/2026-11-28-phase0-foundation-and-data-seed.md` & `docs/superpowers/plans/2026-11-28-phase1-brokers-charts-and-backtester.md`
- Decisions / Rulings:
  - `Ruling: Python powers Data Vault, Charts, Backtesting, AI MCP Bridge, and Python-mode execution; Rust (engine-rust/) is scoped strictly to Phase 3 Live Execution & Pre-Trade Risk Firewall.` (Per user preference #3)
  - `Ruling: Use D:\Manish ALL Code\indian mt\data\vault in ZSTD Apache Parquet for 2-year Equity + Index Options (~10-15 GB target).` (Per user preferences #1 & #2)

## Progress
- [x] Task 1: Python `.venv`, Rust toolchain, `Settings`, & `engine-rust` workspace (`mt-core`, `mt-risk`; note local Windows Application Control blocks unsigned `build_script_build.exe` `os error 4551`, so local execution uses Python mode while Rust compiles cleanly on permissive hosts/VPS)
- [x] Task 2: Canonical `i64` paise + UTC us types & `ParquetVault` atomic writer (`DuckDB` streaming out-of-core dedup preferring `oi > 0` + source priority)
- [x] Task 3: `hf_equities` (`xxparthparekhxx/indian-stock-market-minute-data` 2Y + full daily + `symbols.csv`/`calendar.csv`/`adjustments.csv` — `846,410,395` rows processed across 11 shards)
- [x] Task 4: `hf_options` (`Pavan2pk/nse-options-intraday` + `thetrademarkk/india-index-options-1m` 2Y + daily — `469,937,926` rows processed across 68 shards)
- [x] Task 5: `DuckDB` query service, multi-broker adapters (`upstox_v3`, `dhan_v2`, `angel_smartapi`), Python options & DAG backtester (`greeks.py`, `friction.py`, `indicators.py`, `backtester.py`, `dag_runner.py`), Dual `LiveExecutor`, Feature-Sliced React UI (`frontend/`), and `indian-mt-mcp` bridge (`25/25 pytest` passing, final vault `6.18 GB` ZSTD Parquet)
