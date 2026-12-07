"""Antigravity IDE <-> Indian MT Website MCP Server (`indian-mt-mcp`)."""

from datetime import date
import json
import sys
from pathlib import Path
import duckdb
from mcp.server.mcpserver import MCPServer

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from app.core.config import get_settings
from app.adapters.storage.duckdb_query import VaultQueryService
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.engine.friction import FrictionConfig
from app.engine.strategy_spec import StrategyDagSpec, StrategySpec
from app.services.backtest_svc import BacktestService

mcp = MCPServer("indian-mt-mcp")


@mcp.tool()
def vault_coverage() -> str:
    """Return coverage summary of the local Indian MT ZSTD Parquet Data Vault."""
    s = get_settings()
    return json.dumps(VaultQueryService(s.vault_dir).get_coverage_summary(), indent=2)


@mcp.tool()
def query_market_sql(sql: str) -> str:
    """Run a read-only DuckDB SQL query over `bars_underlying` and `bars_options` views."""
    prefix = sql.lstrip().upper()
    if not prefix.startswith(("SELECT", "WITH", "DESCRIBE", "SHOW", "EXPLAIN")):
        raise ValueError("Only read-only SELECT/WITH/DESCRIBE/SHOW/EXPLAIN queries are permitted.")
    s = get_settings()
    con = duckdb.connect(":memory:", read_only=False)
    try:
        u_glob = (s.underlying_vault_dir / "**" / "*.parquet").as_posix()
        o_glob = (s.options_vault_dir / "**" / "*.parquet").as_posix()
        if any(s.underlying_vault_dir.rglob("*.parquet")):
            con.execute(f"CREATE VIEW bars_underlying AS SELECT * FROM read_parquet('{u_glob}', hive_partitioning=true);")
        if any(s.options_vault_dir.rglob("*.parquet")):
            con.execute(f"CREATE VIEW bars_options AS SELECT * FROM read_parquet('{o_glob}', hive_partitioning=true);")
        rows = con.sql(sql).pl().head(100).to_dicts()
        return json.dumps(rows, default=str, indent=2)
    finally:
        con.close()


@mcp.tool()
def run_backtest_json(spec_json: str, start_date: str, end_date: str, is_dag: bool = False) -> str:
    """Run a strategy or connected Strategy DAG backtest against local Parquet Vault and persist results."""
    s = get_settings()
    state = SQLiteStateStore(s.state_dir / "indian_mt.db")
    svc = BacktestService(VaultQueryService(s.vault_dir), state)
    raw = json.loads(spec_json)
    res = svc.run(
        start_date=date.fromisoformat(start_date),
        end_date=date.fromisoformat(end_date),
        dag=StrategyDagSpec(**raw) if is_dag else None,
        strategy=None if is_dag else StrategySpec(**raw),
        friction=FrictionConfig(),
    )
    return json.dumps({"run_id": res["run_id"], "duration_ms": res["duration_ms"], "metrics": res["metrics"]}, indent=2)


@mcp.tool()
def list_pending_ai_jobs() -> str:
    """List pending natural-language backtest prompts submitted from the Indian MT Website AI Drawer."""
    s = get_settings()
    state = SQLiteStateStore(s.state_dir / "indian_mt.db")
    return json.dumps(state.list_ai_jobs(status="QUEUED"), indent=2)


@mcp.tool()
def publish_ai_result(job_id: str, summary_md: str, run_id: str | None = None) -> str:
    """Publish Antigravity analysis & backtest run_id back into the Indian MT Website UI."""
    s = get_settings()
    state = SQLiteStateStore(s.state_dir / "indian_mt.db")
    state.complete_ai_job(job_id, run_id, summary_md, status="DONE")
    return json.dumps({"ok": True, "job_id": job_id, "run_id": run_id})


if __name__ == "__main__":
    mcp.run()
