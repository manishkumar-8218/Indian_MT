# 05 — Scalability & Future-Proofing Plan (10x / 100x)

> **50-Year Principle:** You don't rewrite a system to scale it — you design the **data layout** and **module boundaries** cleanly on Day 1 so scaling swaps adapters, not business logic.

---

## 1. Growth Projections & What Breaks First

| Scale Tier | Data Footprint | Backtest Workload | Live Execution | What Breaks First & Exact Fix |
| :--- | :--- | :--- | :--- | :--- |
| **1x (Launch / Local PC)**<br>1 user, 2Y NSE Cash + Index Options | ~12–16 GB Parquet (`D:` has 46.5 GB free) | Single 2Y multi-leg DAG in `<500 ms`; 50-run sweeps | 1–5 live strategies via 1 broker WSS | **Nothing** — fits in 16 GB RAM comfortably using DuckDB streaming + ZSTD Parquet. |
| **10x (Power Quant)**<br>5Y full NSE/BSE Cash + 210 Stock Options + Futures + 100s of parameter sweeps | **~60–110 GB** (exceeds `D:\`'s 46.5 GB free!) | 1,000+ param grid sweeps + Walk-Forward Optimization across 50 stocks | 20 concurrent multi-leg strategies across Upstox + Dhan simultaneously | **Breaks #1: `D:\` Disk Capacity.**<br>→ *Fix:* Move `DATA_VAULT_ROOT` env var to `C:\` (`167 GB` free), a 1 TB NVMe, or S3/Cloudflare R2 (`httpfs` reads remote Parquet natively!).<br>**Breaks #2: Full-Chain Option RAM Spikes.**<br>→ *Fix:* Stream expiry-by-expiry via DuckDB partitioned scan (`vault/bars_options/year=Y/expiry=E.parquet`) inside Rayon parallel threads — peak RAM stays `< 2 GB`. |
| **100x (Cloud / Multi-User / Tick L2 Depth)**<br>Tick-by-tick 20/200-level orderbook + 50 concurrent users / strategies | **1–5 TB+** raw ticks & historical option chains | Distributed Monte Carlo + Walk-Forward + Portfolio Margin simulation | Multi-account OMS, low-latency failover, SEBI static IP farm | **Breaks #1: Single-Writer SQLite & Local DuckDB.**<br>→ *Fix:* Swap `MarketDataRepository` → **ClickHouse Cluster + R2 Parquet Cold Tier**; swap `StateRepository` → **PostgreSQL**.<br>**Breaks #2: In-Process PyO3 CPU Ceiling.**<br>→ *Fix:* Extract `mt-vm` + `mt-dag` crates into stateless horizontal **Rust Worker Pool** behind Redis/NATS job queue. |

---

## 2. Clean Plugin & Extension Points (Add New Features Without Touching Core)

### Extension Point A: Adding a New Broker (`BrokerPort` Protocol)
Located at `backend/app/ports/broker_port.py`. Any new broker (e.g., Zerodha Kite, Fyers, Flattrade, Interactive Brokers) implements **only** one adapter folder (`adapters/brokers/<name>/`):
- `authenticate()` / `refresh_session()`
- `fetch_instrument_master() -> Iterator[CanonicalInstrument]`
- `fetch_historical_candles(req) -> ArrowTable`
- `fetch_expired_contracts(underlying, expiry)` / `fetch_expired_candles(...)`
- `stream_ticks(symbols, on_tick)`
- `place_order(OrderIntent)` / `modify_order(...)` / `cancel_order(...)`
- `rate_limit_spec() -> RateLimitPolicy` (enforced automatically by shared `SlidingWindowGovernor`!)
- **UI auto-discovery:** `GET /api/v1/brokers` dynamically emits cards, quota meters, and 1-click toggles for every registered broker adapter!

### Extension Point B: Adding a New Strategy Condition / Indicator (`mt-vm` Trait)
In Rust `crates/mt-vm/src/traits.rs`:
- `trait IndicatorNode`: pure streaming `fn next(&mut self, bar: &Candle) -> Option<f64>` (O(1) memory per bar — zero full-array recomputation!).
- `trait EntryTrigger` / `trait ExitPolicy` / `trait StrikeSelector`: compiled via `enum`-dispatched static traits (zero heap allocation in hot loops!).
- Adding a new rule like *"Enter only when PCR > 1.2 AND IV Rank < 40"* = 1 Rust module + 1 JSON schema descriptor (which Frontend's schema-driven form renders automatically!).

### Extension Point C: Adding a New Frontend Feature Module (`FeatureManifest`)
In `frontend/src/app/featureRegistry.ts`:
```ts
export interface FeatureManifest {
  id: string;
  label: string;
  route: string;
  icon: string;
  group: 'data' | 'research' | 'execute' | 'ai';
  lazyComponent: () => Promise<{ default: React.ComponentType }>;
  requiredCapabilities?: string[];
}
```
Dropping a new feature (e.g. `options-payoff-3d` or `market-scanner`) requires **zero changes** to Charts, Strategy Builder, or Data Vault.

---

## 3. Tech-Debt Risks & Active Guards

1. **Risk: Backtest vs Live Behavior Drift (Look-Ahead Bias)**
   - *Guard:* Both Backtest and Live share the **exact same `mt-vm` Rust state machine**. Backtest feeds minute bar `t` strictly after close of `t` (never peeking `high`/`low` of future bars or end-of-day settlement before `15:30`); option entry uses bar `close` or worst-case `high`/`low` slippage mode!
2. **Risk: Broker API Silent Schema Drift**
   - *Guard:* Contract validation tests (`pydantic` strict models + recorded golden JSON fixtures per broker) verify every broker response before touching Parquet storage.
3. **Risk: Orphaned Strategy Versions vs Trade Logs**
   - *Guard:* Every `BACKTEST_RUN` and `LIVE_SESSION` snapshots an immutable copy of `dag_json` + `friction_profile` so historical runs stay 100% reproducible even after you edit a strategy later.
4. **Risk: Duplicate / Unaligned Candles from Mixed Sources (HF + Upstox + Dhan)**
   - *Guard:* Merge-upsert enforces composite key `(symbol/contract, ts_utc_us)` with explicit precedence (`official_broker_verified > dhan_rolling > upstox_expired > hf_seed`) and runs monotonic timestamp & gap diagnostics on every write.
