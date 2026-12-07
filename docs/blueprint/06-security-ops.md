# 06 — Security, Risk Firewall & Operations Plan

---

## 1. Secrets & Broker Credential Security
- **Zero Plaintext Secrets in Files or DB:**
  - Broker API keys, API secrets, TOTP seeds, and daily OAuth JWT tokens (Upstox, DhanHQ, Angel One) are encrypted using **Windows DPAPI** (`win32crypt` / Python `keyring` Credential Locker) with only non-sensitive profile metadata (`profile_id`, `provider`, `masked_client_id`, `token_expiry`) stored in SQLite.
- **Masking & Log Hygiene:**
  - FastAPI structured logging redacts `Authorization`, `access-token`, `api_secret`, `jwt`, and `totp` headers before writing logs or emitting WebSocket telemetry.
- **No Unintended Remote Exposure:**
  - By default in local mode, FastAPI binds strictly to `127.0.0.1` (`localhost` only) with strict CORS allowing only the local Vite/React origin. If remote access is ever enabled later, enforce mTLS / Tailscale VPN + JWT auth.

---

## 2. Live Execution Risk Firewall & SEBI Compliance

> **Hard Rule:** No live order ever reaches a broker API without passing through `mt-risk::PreTradeFirewall`.

1. **Paper Mode Default Lock:** Every newly created strategy or session starts in `PAPER` mode. Switching to `LIVE` requires an explicit 2-step arming confirmation + valid risk envelope.
2. **Pre-Trade Hard Caps (Configurable per Strategy & Globally):**
   - `max_lots_per_order` & `max_total_open_lots`
   - `max_orders_per_minute` (prevents runaway infinite re-entry loops!)
   - `max_daily_loss_paise` (automatic full square-off + strategy freeze if breached)
   - `stale_feed_cutoff_ms` (blocks new entries if WebSocket ticks pause > 3,000 ms during market hours)
   - `allowed_trading_window` (e.g., `09:16–15:25 IST` blocks accidental AMO/after-hours orders)
3. **Atomic Panic Kill Switch (`POST /api/v1/execution/kill-switch`):**
   - Persistently docked in the top terminal header (`Ctrl+Shift+K` + red confirmation button):
     1. Halts all running `mt-vm` instances immediately.
     2. Cancels all pending open/SL orders via active broker adapter.
     3. Fires market exit orders (auto-sliced by exchange freeze qty, e.g., NIFTY freeze limits) for all open positions.
4. **SEBI / Broker Static IP & Algo Guidelines:**
   - DhanHQ v2 Order APIs and SEBI retail algo norms enforce **Static IP whitelisting** for order placement/modification.
   - *Design:* Add an automated pre-flight check (`GET /api/v1/execution/preflight`) verifying outbound public IP against the user's configured broker whitelist before allowing `LIVE` arming (while `DATA` downloads & `PAPER` trading run cleanly without static IP restrictions!).
5. **Immutable Audit Trail:**
   - Every `OrderIntent`, risk check pass/reject reason, broker HTTP request/response, and fill update appends to `ORDER_AUDIT_LOG` with monotonic sequence IDs (never deleted or updated).

---

## 3. Backups, Disaster Recovery & Data Integrity
- **Parquet Vault:** Immutable append/partition-replace writes (`write to .tmp.parquet -> validate row count & schema -> atomic os.replace`). Never corrupts existing partitions if power drops mid-download!
- **SQLite State (`indian_mt.db`):** WAL mode enabled; automated daily compressed snapshot copied to `data/backups/state_YYYYMMDD.db.zst` (retain last 14 days).
- **Download Checkpoint Recovery:** Every chunked broker download saves `completed_chunks` + `last_synced_date` in `DOWNLOAD_JOBS`. Restarting after a crash or internet drop resumes from the exact next missing month/day.

---

## 4. Observability & Diagnostics
- **Structured Telemetry:** JSON logs (`logs/backend.log`, `logs/engine.log`) with correlation `job_id` / `run_id` / `session_id`.
- **Real-Time Health Bar in UI:**
  - Live Broker Quota Gauge (`Upstox: 420 / 2,000 per 30m`, `Dhan: 1,240 / 100,000 today`)
  - WebSocket Tick Latency (`ms`), DuckDB Cache Hit, Disk Free Warning (`D:` alert if `< 5 GB` free).

---

## 5. Realistic Cost Estimate

| Mode | Monthly Infra Cost | Broker / Data Cost | Notes |
| :--- | :---: | :--- | :--- |
| **Phase 1–2: Local Workstation (Recommended Now)** | **₹0 / month** | • Hugging Face datasets: **₹0** (Free)<br>• Upstox Plus / Dhan / Angel One: **Your existing broker plan** (Dhan Data API ₹499/mo or broker-bundled; Upstox Plus as per user's paid plan; Angel SmartAPI ₹0)<br>• Antigravity IDE AI Bridge: **₹0 extra** | Runs on your existing Windows 12-core / 16 GB PC with full privacy & zero cloud egress fees. |
| **Phase 3 (Optional): Always-On Indian Cloud VPS (Static IP Live Execution)** | **₹1,200 – ₹2,500 / month** (e.g., AWS Mumbai `t3.medium`/Lightsail, DigitalOcean BLR, or Hetzner/E2E Networks w/ Static IP) | Same broker APIs + optional ₹0–₹500 Cloudflare R2 backup storage | Only needed when you want 24×7 unattended live algo execution with SEBI Static IP compliance. |
