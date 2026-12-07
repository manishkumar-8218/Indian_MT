import json
from app.mcp_server import server as mcp_srv


def test_mcp_server_registers_tools_and_lists_pending_ai_jobs(tmp_path, monkeypatch):
    monkeypatch.setenv("INDIAN_MT_DATA_ROOT", str(tmp_path))
    from app.core.config import get_settings

    get_settings.cache_clear()
    try:
        tools = [t.name for t in mcp_srv.mcp._tool_manager.list_tools()]
        assert "vault_coverage" in tools
        assert "query_market_sql" in tools
        assert "run_backtest_json" in tools
        assert "list_pending_ai_jobs" in tools
        assert "publish_ai_result" in tools

        cov = json.loads(mcp_srv.vault_coverage())
        assert cov["total_bytes"] == 0
        assert json.loads(mcp_srv.list_pending_ai_jobs()) == []
    finally:
        get_settings.cache_clear()
