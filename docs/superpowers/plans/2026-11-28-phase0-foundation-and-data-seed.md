# Phase 0: Foundation & 2-Year Parquet Data Vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish the `indian mt` Python + Rust workspace foundation, install dependencies, and download & normalize the last 2 years of NSE Cash Equities, Indices, and Index Options from all 3 Hugging Face datasets into a canonical ZSTD Apache Parquet vault (`~10–15 GB` on `D:\`).

**Architecture:** Python 3.13 (`FastAPI`, `DuckDB`, `Polars`, `PyArrow`, `NumPy`, `Numba`, `SciPy`, `pytest`) powers the data ingestion pipeline, canonical storage normalizer, analytical query engine, and upcoming backtest engine; Rust (`engine-rust/`) is scaffolded as a dedicated workspace reserved strictly for Phase 3 Live Execution & Risk Firewall. Every market bar is normalized at ingestion into UTC epoch microseconds (`ts_utc_us: i64`) and integer paise (`open_paise..close_paise: i64`) inside Hive-partitioned ZSTD Parquet files.

**Tech Stack:** Python 3.13, DuckDB (`httpfs` + Parquet), Polars, PyArrow, Pydantic v2, pytest, Rust (`rustup` / `cargo` for `engine-rust/`).

**Spec:** [03-architecture.md](../../blueprint/03-architecture.md), [04-tech-decisions.md](../../blueprint/04-tech-decisions.md), [07-roadmap.md](../../blueprint/07-roadmap.md)

## Global Constraints
- Default data vault path: `D:\Manish ALL Code\indian mt\data\vault` (all market data in `.parquet`, ZSTD compression).
- Storage footprint target for 2-year NSE Equity + Index Options seed: stay within `10–15 GB` (leave generous headroom on `D:`'s `46.49 GB` free).
- Zero IEEE-754 floats for prices/strikes inside canonical vault: store integer paise (`i64`, `round(price * 100)`).
- Zero naive local timestamps inside canonical vault: store `ts_utc_us` (`INT64` microseconds since Unix epoch UTC); convert IST (`+05:30`) inputs cleanly.
- Atomic writes only: write `.tmp.parquet` then `os.replace` so interrupted runs never corrupt partitions.
- Resumable ingestion checkpoints recorded in `data/state/seed_checkpoints.json` (later migrated/mirrored to SQLite WAL).

## Review Focus
- **Mixed timezone normalization:** `xxparthparekhxx` stores UTC timestamps (with daily bars stamped `18:30 UTC` prior calendar day = `00:00 IST`), whereas `Pavan2pk` and `thetrademarkk` store IST timestamps (`tz-aware` or naive IST) — normalize all reliably without double-shifting by `5:30`.
- **Upstox-sourced `NaN` OI vs `thetrademarkk` real OI:** Both `Pavan2pk` and `thetrademarkk` contain NIFTY/BANKNIFTY/SENSEX 1-min option bars; `Pavan2pk` intraday has `oi = NaN`, while `thetrademarkk` carries real `open_interest`. Dedup logic must prefer non-null OI (`oi >= 0`) over missing OI (`-1`).
- **Float rounding during paise conversion:** Prices like `19.95` or `24500.05` in float32/float64 can produce `1994.9999` if truncated (`int(x * 100)`). Always use `round()` before casting to `int64`.
- **Disk exhaustion & shard streaming failures:** Never download all 13.12 GB of `xxparthparekhxx` blindly to disk first; stream-filter `ts >= cutoff` per remote shard via DuckDB `httpfs` (or bounded streaming chunk) with atomic temp cleanup and retries.
- **Broken or empty candles / zero prices:** Guard against `NaN` OHLC rows in community option datasets without crashing the pipeline; drop invalid rows while counting skipped stats.

---

### Task 1: Workspace Skeleton, Python `.venv`, & Rust Toolchain Setup

**Files:**
- Create: `backend/pyproject.toml`
- Create: `backend/app/__init__.py`
- Create: `backend/app/core/__init__.py`
- Create: `backend/app/core/config.py`
- Create: `engine-rust/Cargo.toml`
- Create: `engine-rust/crates/mt-core/Cargo.toml`
- Create: `engine-rust/crates/mt-core/src/lib.rs`
- Test: `backend/tests/test_config.py`

**Interfaces:**
- Produces: `backend.app.core.config.Settings` (`get_settings() -> Settings`) with `vault_dir`, `underlying_vault_dir`, `options_vault_dir`, `masters_dir`, `state_dir`, `seed_years=2`.

- [ ] **Step 1: Create Python `.venv` and install Phase 0+1 dependencies (`duckdb`, `polars`, `pyarrow`, `fastapi`, `pydantic-settings`, `httpx`, `numpy`, `scipy`, `pytest`, `huggingface-hub`)**
  Run: `python -m venv "d:\Manish ALL Code\indian mt\.venv"` and pip install requirements.
  Expected: `pytest --version`, `python -c "import duckdb, polars, pyarrow"` exit `0`.

- [ ] **Step 2: Check/Install Rust toolchain (`Rustlang.Rustup` via `winget` if desired) & scaffold `engine-rust/`**
  Note: Check if `rustup` installs cleanly without blocking; scaffold `engine-rust/Cargo.toml` + `mt-core` crate so Phase 3 live execution workspace is ready.

- [ ] **Step 3: Write failing test `backend/tests/test_config.py`**
  Assert `Settings()` resolves `vault_dir` under `d:\Manish ALL Code\indian mt\data\vault` and honors `INDIAN_MT_DATA_ROOT` override.

- [ ] **Step 4: Run pytest to verify test fails (ModuleNotFoundError)**
  Run: `.venv\Scripts\python -m pytest backend/tests/test_config.py -v`

- [ ] **Step 5: Implement `backend/pyproject.toml` and `backend/app/core/config.py`**
  Expose `Settings(BaseSettings)` + `ensure_data_dirs()`.

- [ ] **Step 6: Run pytest to verify pass**
  Expected: PASS.

---

### Task 2: Canonical Types & Parquet Vault Writer (`bars_underlying` + `bars_options`)

**Files:**
- Create: `backend/app/core/types.py`
- Create: `backend/app/adapters/__init__.py`
- Create: `backend/app/adapters/storage/__init__.py`
- Create: `backend/app/adapters/storage/parquet_vault.py`
- Test: `backend/tests/test_parquet_vault.py`

**Interfaces:**
- Produces:
  - `to_paise(val: float | int | None) -> int | None` (uses `round(val * 100)`, returns `-1` sentinel where appropriate or nullable `i64` for prices)
  - `ist_to_utc_us(ts_series)` / `utc_to_utc_us(ts_series)`
  - `ParquetVault.write_underlying_partition(df: pl.DataFrame, segment: str, year: int, bucket: str) -> Path`
  - `ParquetVault.write_options_partition(df: pl.DataFrame, underlying: str, year: int) -> Path`

- [ ] **Step 1: Write failing tests in `backend/tests/test_parquet_vault.py`**
  Test:
  1. `to_paise(19.95)` -> `1995`, `to_paise(24500.05)` -> `2450005` (no float truncation bug!).
  2. IST naive timestamp `2025-01-15 09:15:00` converts to `2025-01-15 03:45:00 UTC` microseconds.
  3. Merging two overlapping option partitions where source A (`pavan`) has `oi=-1` and source B (`trademarkk`) has `oi=125000` retains `oi=125000` after deduplication by `(underlying, expiry, strike_paise, option_type, ts_utc_us)`.
  4. Atomic write leaves zero `.tmp.parquet` files behind.

- [ ] **Step 2: Run pytest to verify FAIL**

- [ ] **Step 3: Implement `backend/app/core/types.py` & `backend/app/adapters/storage/parquet_vault.py`**
  Enforce exact Arrow/Polars column types (`Int64`, `Int32`, `Int8`, `Boolean`, `Date`, `String`), ZSTD compression (`compression="zstd"`, `compression_level=3`), sorting, deduplication, and atomic `os.replace`.

- [ ] **Step 4: Run pytest to verify PASS**

---

### Task 3: Hugging Face Equities & Daily Seeder (`xxparthparekhxx/indian-stock-market-minute-data`)

**Files:**
- Create: `backend/app/adapters/datasets/__init__.py`
- Create: `backend/app/adapters/datasets/checkpoints.py`
- Create: `backend/app/adapters/datasets/hf_equities.py`
- Test: `backend/tests/test_hf_equities.py`

**Interfaces:**
- Produces: `seed_hf_equities(vault: ParquetVault, masters_dir: Path, cutoff_date: date, checkpoint_path: Path, shards: list[str] | None = None) -> SeedStats`

- [ ] **Step 1: Write failing test in `backend/tests/test_hf_equities.py`**
  Using a synthetic local Parquet shard mimicking `xxparthparekhxx` schema (`symbol`, `timestamp` UTC µs, `open`, `high`, `low`, `close` float32, `volume`, `oi=0`), test:
  - Filters rows strictly `>= cutoff_date`
  - Separates Indices (`NIFTY`, `NIFTY BANK`, etc. via `symbols.csv`) into `NSE_INDEX` and Equities into `NSE_EQ`
  - Converts OHLC to `open_paise..close_paise` (`Int64`) & `ts_utc_us` (`Int64`)
  - Bucketed partition writes + checkpoint skip on re-run.

- [ ] **Step 2: Run pytest to verify FAIL**

- [ ] **Step 3: Implement `checkpoints.py` and `hf_equities.py`**
  Use DuckDB `httpfs` (`INSTALL httpfs; LOAD httpfs;`) to stream each remote shard `minute/train-00000.parquet`..`00009.parquet` with `WHERE timestamp >= TIMESTAMP '...'`, download `day/train-00000.parquet` + `symbols.csv` + `calendar.csv` + `adjustments.csv`, bucket symbols alphabetically (`A-C`, `D-G`, `H-K`, `L-N`, `O-R`, `S-T`, `U-Z`, `0-9`) by `(segment, year, bucket)`, and checkpoint each completed shard!

- [ ] **Step 4: Run pytest to verify PASS**

---

### Task 4: Hugging Face Index Options Seeder (`Pavan2pk` + `thetrademarkk`)

**Files:**
- Create: `backend/app/adapters/datasets/hf_options.py`
- Test: `backend/tests/test_hf_options.py`

**Interfaces:**
- Produces: `seed_hf_options(vault: ParquetVault, checkpoint_path: Path, cutoff_date: date, underlyings: tuple[str, ...] = ("NIFTY", "BANKNIFTY", "SENSEX")) -> SeedStats`

- [ ] **Step 1: Write failing test in `backend/tests/test_hf_options.py`**
  Using synthetic local Parquet fixtures matching `Pavan2pk` (16-col IST timestamps, `oi=NaN`, `CE`/`PE` strings) and `thetrademarkk` (`tz-aware` IST, `open_interest`, expiry filenames), verify:
  - Normalized to `bars_options` schema (`option_type: 1/-1`, `strike_paise: i64`, `expiry: Date`, `ts_utc_us: i64`, `oi: i64` `-1` if null)
  - Merging both sources preserves `thetrademarkk` real OI while filling missing bars from `Pavan2pk`
  - `thetrademarkk/index/{SYMBOL}.parquet` 1-min spot bars also ingested into `bars_underlying` (`segment=NSE_INDEX`/`BSE_INDEX`) and `Pavan2pk/historical_daily/` ingested cleanly!

- [ ] **Step 2: Run pytest to verify FAIL**

- [ ] **Step 3: Implement `hf_options.py`**
  Download relevant 2-year files from `Pavan2pk/nse-options-intraday` (`upstox_intraday/{U}/{U}_{2024,2025,2026}.parquet` + `historical_daily/`) and `thetrademarkk/india-index-options-1m` (`index/` + `options/{U}/*.parquet` filtered to `>= cutoff_date`), normalize and merge cleanly per `(underlying, year)` with shard-level checkpoints.

- [ ] **Step 4: Run pytest to verify PASS**

---

### Task 5: DuckDB Query Layer, Seeder CLI Runner, & Live 2-Year Data Verification

**Files:**
- Create: `backend/app/adapters/storage/duckdb_query.py`
- Create: `backend/scripts/seed_vault.py`
- Test: `backend/tests/test_duckdb_query.py`

**Interfaces:**
- Produces:
  - `VaultQueryService.get_underlying_candles(symbol, timeframe, start_utc, end_utc) -> pl.DataFrame`
  - `VaultQueryService.get_option_chain_slice(underlying, ts_utc_us, expiry=None) -> pl.DataFrame`
  - `VaultQueryService.get_coverage_summary() -> dict`

- [ ] **Step 1: Write failing test in `backend/tests/test_duckdb_query.py`**
  Verify 5-minute OHLCV resampling from 1-minute Parquet bars using DuckDB `time_bucket`, exact `SUM(volume)` / `LAST(oi)` aggregation, and option chain lookup at a timestamp.

- [ ] **Step 2: Run pytest to verify FAIL**

- [ ] **Step 3: Implement `duckdb_query.py` and `seed_vault.py`**

- [ ] **Step 4: Run full pytest suite**
  Expected: ALL tests PASS.

- [ ] **Step 5: Execute `seed_vault.py` to download & build the real 2-year NSE Equity + Index Options Parquet Vault on `D:\`**
  Verify disk footprint (`~10–15 GB`), row counts, symbol coverage, and benchmark `< 100 ms` DuckDB query latency!
