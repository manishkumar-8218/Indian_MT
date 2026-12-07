# 00 — Deep Research Dossier (Verified Sources & Benchmarks)

> **Purpose:** Ground every architectural decision in verified API specs, real dataset schemas, actual Indian regulatory cost rules, and competitor benchmarks rather than assumptions.

---

## 1. Hugging Face Free Datasets Audited

| Dataset | Scope & Granularity | Date Range | Size / Files | Schema & Quirks (Critical Findings) |
| :--- | :--- | :--- | :--- | :--- |
| **`xxparthparekhxx/indian-stock-market-minute-data`** | **Cash Equity, ETFs & Indices** (`3,182` NSE symbols) — 1-min + Daily | Daily: `2000-01-03 → 2026-11-13` (7.97M rows)<br>1-Min: `2022-01-03 → 2026-11-14` (968.78M rows) | `minute/`: 10 shards = **13.12 GB** (`~1.33 GB` each)<br>`day/`: **126.38 MB**<br>+ `symbols.csv`, `calendar.csv`, `adjustments.csv` | - Sorted by `(symbol, timestamp)` → supports **HTTP range-request predicate pushdown** via DuckDB/Polars (fetch last 2 years ~5–6 GB without pulling all 13.12 GB).<br>- `timestamp` is **UTC µs** (`daily` bars stamped `18:30 UTC` prior day = `00:00 IST`).<br>- Split/bonus **adjusted** (`adjustments.csv` tracks re-adjusted symbols).<br>- **`oi` is always `0`** (Cash/Equity only — **NO F&O options/futures**).<br>- Survivorship bias for stocks delisted before Jan 2026. |
| **`Pavan2pk/nse-options-intraday`** | **NIFTY, BANKNIFTY, SENSEX Options** — 1-min + Daily F&O Bhavcopy | 1-min: Oct 2024 → 2026 (`BANKNIFTY` Mar 2024+)<br>Daily EOD: **2001 → present** | **~2.3 GB** total across 62 Parquet files (`{UNDERLYING}_{YEAR}.parquet`) | - 16-column canonical schema (`date`, `timestamp` IST, `underlying`, `expiry`, `strike`, `option_type`, `exercise_style`, OHLC, `volume`, `oi`, `settle_price`, `source`, `granularity`).<br>- **Quirk:** Intraday track sourced from Upstox expired candles has **`oi = NaN`** and `settle_price = NaN`. |
| **`thetrademarkk/india-index-options-1m`** | **Index Spot + Options** (`NIFTY`, `BANKNIFTY`, `SENSEX` — 267 NIFTY expiry files) + **210 Stock Options** (`stocks_options/`) + **MCX** (`mcx/`) | ~2021 → 2026 | Modular per-expiry Parquet files (e.g., `NIFTY/2021-05-27.parquet` ~2–4 MB each) | - Includes `open_interest` + `volume` + `trading_day` in **tz-aware IST**.<br>- Partial coverage on deep/illiquid OTM strikes.<br>- **License:** `cc-by-nc-4.0` (personal/research/non-commercial use only). |

### Key Strategic Takeaway on Data Seeding
- **Don't burn broker API quotas downloading years of equity history!** Seed 2 years of ALL 3,182 NSE equities/indices directly from `xxparthparekhxx/indian-stock-market-minute-data` + index/stock options from `Pavan2pk/nse-options-intraday` & `thetrademarkk/india-index-options-1m` in minutes.
- Use **Upstox Plus / DhanHQ v2 / Angel One** strictly for:
  1. Delta sync from dataset cutoff (`2026-11-14`) → Today + Live Market.
  2. Missing F&O strikes, Futures historical curves, BSE stocks, and MCX/CDS contracts not present in HF.
  3. Authentic **OI + IV** backfills via Dhan Rolling Options where Upstox expired intraday lacks `oi`.

---

## 2. Broker API Capabilities & Rate-Limit Matrix

| Capability | Upstox API v3 (+ Upstox Plus) | DhanHQ API v2 | Angel One SmartAPI |
| :--- | :--- | :--- | :--- |
| **Regular Historical** | `GET /v3/historical-candle/{key}/{unit}/{interval}/{to}/{from}`<br>• 1-min from Jan 2022; Daily from Jan 2000<br>• 1–15m cap: **1 month/call** | `POST /v2/charts/intraday` (1,5,15,25,60m; max **90 days/call**, **5 yrs** depth, `oi: true`)<br>`POST /v2/charts/historical` (daily) | `getCandleData` (`ONE_MINUTE` max **30 days / 8,000 candles**, NFO/BFO from ~2016 active/recent) |
| **Expired F&O Data** | **Upstox Plus Required:**<br>• `/v2/expired-instruments/expiries`<br>• `/v2/expired-instruments/option/contract`<br>• `/v2/expired-instruments/future/contract`<br>• `/v2/expired-instruments/historical-candle/{expired_key}/{interval}/{to}/{from}` | **Rolling Options API (No contract lookup needed!):**<br>`POST /v2/charts/rollingoption`<br>• Up to **5 years**, 1-min (`1,5,15,25,60`)<br>• `ATM` to `ATM±10` (near expiry)<br>• Returns **`open, high, low, close, iv, volume, strike, oi, spot`**! | Limited/no archive support for expired option contracts via standard endpoint; best for active contracts & equity |
| **Rate Limits** | **Multi-window strict cap:**<br>• **50 req/sec**<br>• **500 req/min**<br>• **2,000 req/30 min** (`429 UDAPI10005`) | • Data APIs: **5 req/sec**, **100,000 req/day** (`RL001`)<br>• Orders: **10 req/sec**, **7,000/day**<br>• Option Chain: 1 req/3 sec | Strict per-sec & per-min throttling (`429`); requires paced chunking + Scrip Master JSON |
| **Instrument Master** | `https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz` (NSE, BSE, NFO, BFO, MCX, CDS) | Dhan Scrip Master CSV (`api-scrip-master.csv`) | Open-source Scrip Master JSON |
| **Live WebSocket** | Market Data Feed v3: `GET /v3/feed/market-data-feed/authorize` → **WSS + Protobuf**, up to **5,000 symbols**, Option Greeks + Depth + CAS | `wss://api-feed.dhan.co`: **Binary**, up to 5 conns × **5,000 instruments** (Ticker/Quote/Full + 20/200-level depth) | WebSocket 2.0 binary feed (LTP/Quote/SnapQuote) |
| **Order Execution** | Order API v3 (`POST /v3/order/place`, modify, cancel, multi-order/slicing) | Order API + **Super Orders** (`POST /v2/super/orders`: atomic Entry + Target + SL + `trailJump`). *Requires whitelisted Static IP* | SmartAPI Order API + GTT/Robo orders |

### Critical Engineering Catch on Rate Limits
- Upstox's **2,000 req / 30 min** ceiling means sustained throughput is **~1.11 req/sec** over 30-min windows despite the 50 req/s burst cap! Bursting blindly at 50 req/s exhausts 30 minutes of quota in **40 seconds**.
- **Solution:** Build a **3-bucket sliding-window rate governor** in our ingestion worker + **Multi-Broker Auto-Routing** (use Dhan's 5 req/sec / 100k/day pool for index rolling options with `oi` + `iv`, and Upstox Plus for specific historical expired stock options/futures and multi-exchange cash data!).

---

## 3. Indian Options Backtesting & Algo Platform Benchmark

| Feature | StockMock | AlgoTest | QuantMan | **Our Platform (`Indian MT`) Target** |
| :--- | :--- | :--- | :--- | :--- |
| **Execution Speed** | Very fast (pre-indexed) | Fast cloud | Moderate | **Rust + Rayon + DuckDB/Arrow** (<300ms 2-yr backtest on local 12-core CPU) |
| **Combined Straddle** | Strong | Strong | Strong | Full Combined Premium + Combined MTM + Straddle-Width strike selection |
| **Delta / Greeks Legs** | Basic | Strong | Strong | Live & Historical Black-Scholes IV/Delta solver in Rust (`statrs`) per 1-min bar |
| **Wait & Trade / Re-Entry** | Limited | Strong | Advanced Trees | Full State-Machine per Leg (`Wait&Trade`, `RE-ASAP`, `RE-COST`, `RE-MOMENTUM`, `Re-Execute`) |
| **Trail SL & Profit Lock** | Basic leg SL/Lock | Good | Very Advanced | Leg-wise + Combined MTM `Lock`, `Lock & Trail`, `Move SL to Cost on Opposite Leg SL` |
| **Multi-Strategy Chaining** | Portfolio combine only | Portfolio combine | Rule trees | **True Strategy DAG (Connected Strategies)**: trigger Strategy B when Strategy A hits SL/Target/Time/VIX regime! |
| **Chart + Trade Replay** | Basic payoff/PNL | Payoff + stats | Charts + rules | **TradingView Lightweight Charts v5** (Price + Volume + OI multi-pane + exact Entry/Exit markers + candle replay!) |
| **Realistic Friction** | Optional slippage | Basic | Configurable | Exact Indian Statutory Engine: Brokerage + **0.15% Sell STT** + **~0.035% NSE Exch** + **0.003% Buy Stamp** + **₹10/Cr SEBI** + **18% GST on (Brk+Exch+SEBI)** + Dynamic Expiry Slippage! |
| **AI Prompt Workflow** | None | None | None | **Native Antigravity MCP Bridge + In-App AI Copilot** |

---

## 4. Analytical Database & Compute Stack Comparison

- **Winner for Local + Scalable Architecture:** **Apache Parquet (ZSTD partitioned) + Embedded DuckDB + Rust Engine (`PyO3`/`maturin`) + FastAPI** (with SQLite WAL for transactional app state).
- **Why not ClickHouse/TimescaleDB on Day 1?** On a single 16 GB RAM Windows workstation (`D:` = 46.5 GB free, `C:` = 167 GB free), ClickHouse/Docker adds permanent RAM overhead and ops friction, whereas **Parquet + DuckDB** achieves ~1–3 GB/sec vectorized scans directly over ZSTD-compressed columnar files using zero idle RAM, and streams **Apache Arrow** batches zero-copy straight into Rust!
- **100x Upgrade Path:** Because data is stored in canonical Hive-partitioned Parquet (`segment=NSE_FO/underlying=NIFTY/year=2025/data.parquet`), migrating to **ClickHouse + S3/Cloudflare R2** or **DuckDB MotherDuck / TimescaleDB** for multi-user cloud SaaS later requires changing only the `MarketDataRepository` adapter — **zero strategy/backtest code changes**.
