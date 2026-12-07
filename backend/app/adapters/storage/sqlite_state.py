from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any
from uuid import uuid4


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SQLiteStateStore:
    """WAL-mode SQLite transactional state for broker toggles, jobs, strategies, audit logs & AI queue."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()
        with self._conn() as con:
            con.execute(
                "UPDATE download_jobs SET status='PAUSED',error_text='Interrupted by application restart; resume to continue',updated_at=? WHERE status='RUNNING'",
                (_utc_now_iso(),),
            )

    def _conn(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.db_path, timeout=15.0)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL;")
        con.execute("PRAGMA foreign_keys=ON;")
        return con

    def _init_schema(self) -> None:
        with self._conn() as con:
            con.executescript(
                """
                CREATE TABLE IF NOT EXISTS broker_profiles (
                    id TEXT PRIMARY KEY,
                    provider TEXT NOT NULL,
                    label TEXT NOT NULL,
                    is_active_data INTEGER NOT NULL DEFAULT 0,
                    is_active_exec INTEGER NOT NULL DEFAULT 0,
                    auth_status TEXT NOT NULL DEFAULT 'UNCONFIGURED',
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS download_jobs (
                    id TEXT PRIMARY KEY,
                    source TEXT NOT NULL,
                    spec_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    completed_chunks INTEGER NOT NULL DEFAULT 0,
                    total_chunks INTEGER NOT NULL DEFAULT 0,
                    rows_written INTEGER NOT NULL DEFAULT 0,
                    checkpoint_json TEXT NOT NULL DEFAULT '{}',
                    error_text TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS option_contract_sync (
                    underlying TEXT NOT NULL,
                    expiry TEXT NOT NULL,
                    instrument_key TEXT NOT NULL,
                    timeframe TEXT NOT NULL,
                    status TEXT NOT NULL,
                    rows_written INTEGER NOT NULL DEFAULT 0,
                    error_text TEXT,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (underlying, expiry, instrument_key, timeframe)
                );
                CREATE TABLE IF NOT EXISTS strategies (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    version INTEGER NOT NULL DEFAULT 1,
                    spec_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS strategy_dags (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    dag_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS backtest_runs (
                    id TEXT PRIMARY KEY,
                    dag_id TEXT,
                    strategy_snapshot_json TEXT NOT NULL,
                    metrics_json TEXT NOT NULL,
                    trades_json TEXT NOT NULL,
                    equity_json TEXT NOT NULL,
                    duration_ms INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS order_audit_log (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    client_order_id TEXT UNIQUE NOT NULL,
                    mode TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    broker_resp_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ai_jobs (
                    id TEXT PRIMARY KEY,
                    prompt TEXT NOT NULL,
                    context_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'QUEUED',
                    run_id TEXT,
                    summary_md TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ai_usage_budget (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    monthly_limit_usd REAL NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS ai_usage_ledger (
                    id TEXT PRIMARY KEY,
                    model TEXT NOT NULL,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS watchlists (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    items_json TEXT NOT NULL DEFAULT '[]',
                    auto_sync INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_users (
                    username TEXT PRIMARY KEY,
                    salt_hex TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_sessions (
                    token_hash TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def app_user_exists(self) -> bool:
        with self._conn() as con:
            return con.execute("SELECT 1 FROM app_users LIMIT 1").fetchone() is not None

    def create_app_user(self, username: str, salt_hex: str, password_hash: str) -> bool:
        with self._conn() as con:
            try:
                con.execute(
                    "INSERT INTO app_users(username,salt_hex,password_hash,created_at) VALUES(?,?,?,?)",
                    (username, salt_hex, password_hash, _utc_now_iso()),
                )
                return True
            except sqlite3.IntegrityError:
                return False

    def get_app_user(self, username: str) -> dict[str, str] | None:
        with self._conn() as con:
            row = con.execute("SELECT username,salt_hex,password_hash FROM app_users WHERE username=?", (username,)).fetchone()
            return dict(row) if row else None

    def create_app_session(self, token_hash: str, username: str, expires_at: str) -> None:
        with self._conn() as con:
            con.execute("DELETE FROM app_sessions WHERE expires_at < ?", (_utc_now_iso(),))
            con.execute(
                "INSERT OR REPLACE INTO app_sessions(token_hash,username,expires_at,created_at) VALUES(?,?,?,?)",
                (token_hash, username, expires_at, _utc_now_iso()),
            )

    def is_valid_app_session(self, token_hash: str) -> bool:
        if not token_hash:
            return False
        with self._conn() as con:
            row = con.execute(
                "SELECT 1 FROM app_sessions WHERE token_hash=? AND expires_at >= ?",
                (token_hash, _utc_now_iso()),
            ).fetchone()
            return row is not None

    def revoke_app_session(self, token_hash: str) -> None:
        with self._conn() as con:
            con.execute("DELETE FROM app_sessions WHERE token_hash=?", (token_hash,))

    def option_contract_sync_status(self, underlying: str, expiry: str, instrument_key: str, timeframe: str) -> str | None:
        with self._conn() as con:
            row = con.execute(
                "SELECT status FROM option_contract_sync WHERE underlying=? AND expiry=? AND instrument_key=? AND timeframe=?",
                (underlying.upper(), expiry, instrument_key, timeframe),
            ).fetchone()
        return str(row["status"]) if row else None

    def set_option_contract_sync_status(
        self, underlying: str, expiry: str, instrument_key: str, timeframe: str,
        status: str, rows_written: int = 0, error_text: str | None = None,
    ) -> None:
        with self._conn() as con:
            con.execute(
                """INSERT INTO option_contract_sync
                   (underlying,expiry,instrument_key,timeframe,status,rows_written,error_text,updated_at)
                   VALUES (?,?,?,?,?,?,?,?)
                   ON CONFLICT(underlying,expiry,instrument_key,timeframe) DO UPDATE SET
                   status=excluded.status,rows_written=excluded.rows_written,error_text=excluded.error_text,updated_at=excluded.updated_at""",
                (underlying.upper(), expiry, instrument_key, timeframe, status, rows_written, error_text, _utc_now_iso()),
            )

    def clear_historical_download_state(self) -> None:
        """Clear market-data job/contract markers while preserving broker and strategy state."""
        with self._conn() as con:
            con.execute("DELETE FROM download_jobs")
            con.execute("DELETE FROM option_contract_sync")

    def set_download_job_total_chunks(self, job_id: str, total_chunks: int) -> None:
        with self._conn() as con:
            con.execute(
                "UPDATE download_jobs SET total_chunks=?,updated_at=? WHERE id=?",
                (max(0, int(total_chunks)), _utc_now_iso(), job_id),
            )

    def upsert_broker_profile(self, profile_id: str, provider: str, label: str) -> None:
        now = _utc_now_iso()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO broker_profiles (id, provider, label, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET provider=excluded.provider, label=excluded.label, updated_at=excluded.updated_at
                """,
                (profile_id, provider, label, now),
            )

    def set_broker_auth_status(self, profile_id: str, auth_status: str) -> None:
        with self._conn() as con:
            con.execute(
                "UPDATE broker_profiles SET auth_status=?, updated_at=? WHERE id=?",
                (auth_status, _utc_now_iso(), profile_id),
            )

    def set_active_broker(self, profile_id: str, role: str, active: bool = True) -> None:
        col = "is_active_data" if role == "data" else "is_active_exec"
        now = _utc_now_iso()
        with self._conn() as con:
            if active:
                con.execute(f"UPDATE broker_profiles SET {col}=0, updated_at=?", (now,))
            con.execute(
                f"UPDATE broker_profiles SET {col}=?, updated_at=? WHERE id=?",
                (1 if active else 0, now, profile_id),
            )

    def list_broker_profiles(self) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute("SELECT * FROM broker_profiles ORDER BY id").fetchall()
            return [
                {
                    "id": r["id"],
                    "provider": r["provider"],
                    "label": r["label"],
                    "is_active_data": bool(r["is_active_data"]),
                    "is_active_exec": bool(r["is_active_exec"]),
                    "auth_status": r["auth_status"],
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ]

    def create_download_job(self, source: str, spec: dict[str, Any], total_chunks: int) -> str:
        job_id = uuid4().hex[:12]
        now = _utc_now_iso()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO download_jobs (id, source, spec_json, status, completed_chunks, total_chunks, rows_written, checkpoint_json, created_at, updated_at)
                VALUES (?, ?, ?, 'PENDING', 0, ?, 0, '{}', ?, ?)
                """,
                (job_id, source, json.dumps(spec), total_chunks, now, now),
            )
        return job_id

    def update_download_progress(
        self,
        job_id: str,
        *,
        status: str | None = None,
        completed_chunks: int | None = None,
        rows_written: int | None = None,
        checkpoint: dict[str, Any] | None = None,
        error_text: str | None = None,
    ) -> None:
        fields = ["updated_at=?"]
        params: list[Any] = [_utc_now_iso()]
        if status is not None:
            fields.append("status=?")
            params.append(status)
        if completed_chunks is not None:
            fields.append("completed_chunks=?")
            params.append(completed_chunks)
        if rows_written is not None:
            fields.append("rows_written=?")
            params.append(rows_written)
        if checkpoint is not None:
            fields.append("checkpoint_json=?")
            params.append(json.dumps(checkpoint))
        if error_text is not None:
            fields.append("error_text=?")
            params.append(error_text)
        params.append(job_id)
        with self._conn() as con:
            con.execute(f"UPDATE download_jobs SET {', '.join(fields)} WHERE id=?", params)

    def get_download_job(self, job_id: str) -> dict[str, Any] | None:
        with self._conn() as con:
            r = con.execute("SELECT * FROM download_jobs WHERE id=?", (job_id,)).fetchone()
            if not r:
                return None
            return self._row_to_job(r)

    def list_download_jobs(self, limit: int = 30) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute("SELECT * FROM download_jobs ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
            return [self._row_to_job(r) for r in rows]

    @staticmethod
    def _row_to_job(r: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": r["id"],
            "source": r["source"],
            "spec": json.loads(r["spec_json"]),
            "status": r["status"],
            "completed_chunks": r["completed_chunks"],
            "total_chunks": r["total_chunks"],
            "rows_written": r["rows_written"],
            "checkpoint": json.loads(r["checkpoint_json"]),
            "error_text": r["error_text"],
            "created_at": r["created_at"],
            "updated_at": r["updated_at"],
        }

    def save_strategy(self, name: str, spec: dict[str, Any], strategy_id: str | None = None) -> str:
        sid = strategy_id or uuid4().hex[:12]
        now = _utc_now_iso()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO strategies (id, name, version, spec_json, updated_at)
                VALUES (?, ?, 1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET name=excluded.name, version=strategies.version+1, spec_json=excluded.spec_json, updated_at=excluded.updated_at
                """,
                (sid, name, json.dumps(spec), now),
            )
        return sid

    @staticmethod
    def _strategy_name_key(name: str) -> str:
        return " ".join(name.strip().split()).casefold()

    def create_strategy(self, name: str, spec: dict[str, Any]) -> str:
        clean_name = " ".join(name.strip().split())
        if not clean_name:
            raise ValueError("Strategy name is required.")
        name_key = self._strategy_name_key(clean_name)
        sid = uuid4().hex[:12]
        with self._conn() as con:
            con.execute("BEGIN IMMEDIATE")
            rows = con.execute("SELECT id, name FROM strategies").fetchall()
            if any(self._strategy_name_key(row["name"]) == name_key for row in rows):
                raise ValueError("A strategy with this name already exists.")
            now = _utc_now_iso()
            con.execute(
                "INSERT INTO strategies (id, name, version, spec_json, updated_at) VALUES (?, ?, 1, ?, ?)",
                (sid, clean_name, json.dumps(spec), now),
            )
        return sid

    def rename_strategy(self, strategy_id: str, name: str) -> None:
        clean_name = " ".join(name.strip().split())
        if not clean_name:
            raise ValueError("Strategy name is required.")
        name_key = self._strategy_name_key(clean_name)
        with self._conn() as con:
            con.execute("BEGIN IMMEDIATE")
            rows = con.execute("SELECT id, name, spec_json FROM strategies").fetchall()
            selected = next((row for row in rows if row["id"] == strategy_id), None)
            if selected is None:
                raise KeyError("Strategy not found.")
            if any(row["id"] != strategy_id and self._strategy_name_key(row["name"]) == name_key for row in rows):
                raise ValueError("A strategy with this name already exists.")
            spec = json.loads(selected["spec_json"])
            spec["name"] = clean_name
            con.execute(
                "UPDATE strategies SET name=?, version=version+1, spec_json=?, updated_at=? WHERE id=?",
                (clean_name, json.dumps(spec), _utc_now_iso(), strategy_id),
            )

    def update_strategy(self, strategy_id: str, name: str, spec: dict[str, Any]) -> None:
        clean_name = " ".join(name.strip().split())
        if not clean_name:
            raise ValueError("Strategy name is required.")
        name_key = self._strategy_name_key(clean_name)
        with self._conn() as con:
            con.execute("BEGIN IMMEDIATE")
            rows = con.execute("SELECT id, name FROM strategies").fetchall()
            if not any(row["id"] == strategy_id for row in rows):
                raise KeyError("Strategy not found.")
            if any(row["id"] != strategy_id and self._strategy_name_key(row["name"]) == name_key for row in rows):
                raise ValueError("A strategy with this name already exists.")
            updated_spec = {**spec, "id": strategy_id, "name": clean_name}
            con.execute(
                "UPDATE strategies SET name=?, version=version+1, spec_json=?, updated_at=? WHERE id=?",
                (clean_name, json.dumps(updated_spec), _utc_now_iso(), strategy_id),
            )

    def delete_strategy(self, strategy_id: str) -> bool:
        with self._conn() as con:
            cur = con.execute("DELETE FROM strategies WHERE id=?", (strategy_id,))
            return cur.rowcount > 0

    def list_strategies(self) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute("SELECT * FROM strategies ORDER BY updated_at DESC").fetchall()
            return [
                {"id": r["id"], "name": r["name"], "version": r["version"], "spec": json.loads(r["spec_json"]), "updated_at": r["updated_at"]}
                for r in rows
            ]

    def save_backtest_run(
        self,
        snapshot: dict[str, Any],
        metrics: dict[str, Any],
        trades: list[dict[str, Any]],
        equity: list[dict[str, Any]],
        duration_ms: int,
        dag_id: str | None = None,
    ) -> str:
        rid = uuid4().hex[:12]
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO backtest_runs (id, dag_id, strategy_snapshot_json, metrics_json, trades_json, equity_json, duration_ms, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (rid, dag_id, json.dumps(snapshot), json.dumps(metrics), json.dumps(trades), json.dumps(equity), duration_ms, _utc_now_iso()),
            )
        return rid

    def get_backtest_run(self, run_id: str) -> dict[str, Any] | None:
        with self._conn() as con:
            r = con.execute("SELECT * FROM backtest_runs WHERE id=?", (run_id,)).fetchone()
            if not r:
                return None
            return {
                "id": r["id"],
                "dag_id": r["dag_id"],
                "snapshot": json.loads(r["strategy_snapshot_json"]),
                "metrics": json.loads(r["metrics_json"]),
                "trades": json.loads(r["trades_json"]),
                "equity": json.loads(r["equity_json"]),
                "duration_ms": r["duration_ms"],
                "created_at": r["created_at"],
            }

    def list_backtest_runs(self, limit: int = 25) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute(
                "SELECT id, dag_id, metrics_json, duration_ms, created_at FROM backtest_runs ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [
                {"id": r["id"], "dag_id": r["dag_id"], "metrics": json.loads(r["metrics_json"]), "duration_ms": r["duration_ms"], "created_at": r["created_at"]}
                for r in rows
            ]

    def get_ai_usage_budget(self) -> dict[str, Any]:
        month = datetime.now(timezone.utc).strftime("%Y-%m")
        with self._conn() as con:
            row = con.execute("SELECT monthly_limit_usd FROM ai_usage_budget WHERE id=1").fetchone()
            spent = con.execute(
                "SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM ai_usage_ledger WHERE substr(created_at,1,7)=?",
                (month,),
            ).fetchone()["spent"]
        limit = float(row["monthly_limit_usd"]) if row else 0.0
        return {"month": month, "monthly_limit_usd": limit, "spent_usd": round(float(spent), 6), "remaining_usd": round(max(0.0, limit - float(spent)), 6) if limit > 0 else None, "enabled": limit > 0}

    def set_ai_usage_budget(self, monthly_limit_usd: float) -> dict[str, Any]:
        with self._conn() as con:
            con.execute(
                "INSERT INTO ai_usage_budget(id, monthly_limit_usd, updated_at) VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET monthly_limit_usd=excluded.monthly_limit_usd, updated_at=excluded.updated_at",
                (monthly_limit_usd, _utc_now_iso()),
            )
        return self.get_ai_usage_budget()

    def record_ai_usage(self, model: str, input_tokens: int, output_tokens: int, cost_usd: float) -> None:
        with self._conn() as con:
            con.execute(
                "INSERT INTO ai_usage_ledger(id, model, input_tokens, output_tokens, cost_usd, created_at) VALUES(?,?,?,?,?,?)",
                (uuid4().hex, model, input_tokens, output_tokens, cost_usd, _utc_now_iso()),
            )

    def enqueue_ai_job(self, prompt: str, context: dict[str, Any] | None = None) -> str:
        jid = uuid4().hex[:12]
        now = _utc_now_iso()
        with self._conn() as con:
            con.execute(
                "INSERT INTO ai_jobs (id, prompt, context_json, status, created_at, updated_at) VALUES (?, ?, ?, 'QUEUED', ?, ?)",
                (jid, prompt, json.dumps(context or {}), now, now),
            )
        return jid

    def complete_ai_job(self, job_id: str, run_id: str | None, summary_md: str, status: str = "DONE") -> None:
        with self._conn() as con:
            con.execute(
                "UPDATE ai_jobs SET status=?, run_id=?, summary_md=?, updated_at=? WHERE id=?",
                (status, run_id, summary_md, _utc_now_iso(), job_id),
            )

    def list_ai_jobs(self, status: str | None = None, limit: int = 20) -> list[dict[str, Any]]:
        with self._conn() as con:
            if status:
                rows = con.execute("SELECT * FROM ai_jobs WHERE status=? ORDER BY created_at DESC LIMIT ?", (status, limit)).fetchall()
            else:
                rows = con.execute("SELECT * FROM ai_jobs ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
            return [
                {
                    "id": r["id"],
                    "prompt": r["prompt"],
                    "context": json.loads(r["context_json"]),
                    "status": r["status"],
                    "run_id": r["run_id"],
                    "summary_md": r["summary_md"],
                    "created_at": r["created_at"],
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ]

    def record_order_audit(
        self,
        *,
        session_id: str,
        client_order_id: str,
        mode: str,
        payload: dict[str, Any],
        response: dict[str, Any],
    ) -> str:
        aid = uuid4().hex[:12]
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO order_audit_log (id, session_id, client_order_id, mode, payload_json, broker_resp_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (aid, session_id, client_order_id, mode, json.dumps(payload), json.dumps(response), _utc_now_iso()),
            )
        return aid

    def list_order_audit(self, session_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        with self._conn() as con:
            if session_id:
                rows = con.execute(
                    "SELECT * FROM order_audit_log WHERE session_id=? ORDER BY created_at DESC LIMIT ?",
                    (session_id, limit),
                ).fetchall()
            else:
                rows = con.execute(
                    "SELECT * FROM order_audit_log ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            return [
                {
                    "id": r["id"],
                    "session_id": r["session_id"],
                    "client_order_id": r["client_order_id"],
                    "mode": r["mode"],
                    "payload": json.loads(r["payload_json"]),
                    "response": json.loads(r["broker_resp_json"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]

    def list_watchlists(self) -> list[dict[str, Any]]:
        with self._conn() as con:
            rows = con.execute("SELECT * FROM watchlists ORDER BY updated_at ASC").fetchall()
            if not rows:
                now = _utc_now_iso()
                defaults = [
                    (
                        "wl_indices",
                        "Indices & F&O Core",
                        [
                            {"symbol": "NIFTY", "exchange": "NSE", "asset_class": "INDEX"},
                            {"symbol": "BANKNIFTY", "exchange": "NSE", "asset_class": "INDEX"},
                            {"symbol": "SENSEX", "exchange": "BSE", "asset_class": "INDEX"},
                            {"symbol": "FINNIFTY", "exchange": "NSE", "asset_class": "INDEX"},
                        ],
                        1,
                    ),
                    (
                        "wl_bluechips",
                        "Nifty Bluechips",
                        [
                            {"symbol": "RELIANCE", "exchange": "NSE", "asset_class": "EQ"},
                            {"symbol": "TCS", "exchange": "NSE", "asset_class": "EQ"},
                            {"symbol": "HDFCBANK", "exchange": "NSE", "asset_class": "EQ"},
                            {"symbol": "INFY", "exchange": "NSE", "asset_class": "EQ"},
                            {"symbol": "ICICIBANK", "exchange": "NSE", "asset_class": "EQ"},
                            {"symbol": "SBIN", "exchange": "NSE", "asset_class": "EQ"},
                        ],
                        0,
                    ),
                ]
                for wid, name, items, auto_sync in defaults:
                    con.execute(
                        "INSERT INTO watchlists (id, name, items_json, auto_sync, updated_at) VALUES (?, ?, ?, ?, ?)",
                        (wid, name, json.dumps(items), auto_sync, now),
                    )
                rows = con.execute("SELECT * FROM watchlists ORDER BY updated_at ASC").fetchall()
            return [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "items": json.loads(r["items_json"]),
                    "auto_sync": bool(r["auto_sync"]),
                    "updated_at": r["updated_at"],
                }
                for r in rows
            ]

    def save_watchlist(
        self,
        *,
        name: str,
        items: list[dict[str, Any]],
        watchlist_id: str | None = None,
        auto_sync: bool = False,
    ) -> dict[str, Any]:
        wid = watchlist_id or f"wl_{uuid4().hex[:8]}"
        now = _utc_now_iso()
        with self._conn() as con:
            con.execute(
                """
                INSERT INTO watchlists (id, name, items_json, auto_sync, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET name=excluded.name, items_json=excluded.items_json, auto_sync=excluded.auto_sync, updated_at=excluded.updated_at
                """,
                (wid, name.strip() or "Custom Watchlist", json.dumps(items), 1 if auto_sync else 0, now),
            )
        return {"id": wid, "name": name.strip() or "Custom Watchlist", "items": items, "auto_sync": auto_sync, "updated_at": now}

    def delete_watchlist(self, watchlist_id: str) -> None:
        with self._conn() as con:
            con.execute("DELETE FROM watchlists WHERE id=?", (watchlist_id,))
