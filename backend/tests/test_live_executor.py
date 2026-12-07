import asyncio
import time
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.engine.live_executor import LiveExecutor, RiskConfig
from app.ports.broker_port import OrderIntent


def test_live_executor_enforces_risk_limits_paper_mode_and_kill_switch(tmp_path):
    state = SQLiteStateStore(tmp_path / "exec.db")
    cfg = RiskConfig(
        mode="PAPER",
        max_lots_per_order=2,
        lot_size=25,
        max_orders_per_minute=2,
        max_daily_loss_paise=200000,
        stale_tick_cutoff_ms=3000,
    )
    executor = LiveExecutor(config=cfg, state=state, session_id="sess_1")
    executor.record_tick(int(time.time() * 1000))

    # 1. Paper order within limits succeeds and logs to immutable audit log
    ok_intent = OrderIntent(
        client_order_id="ord_1",
        symbol="NIFTY25JAN24000CE",
        instrument_key="NSE_FO|123",
        exchange="NFO",
        side="SELL",
        quantity=50,
        order_type="MARKET",
        product="INTRADAY",
    )
    res1 = asyncio.run(executor.submit_order(ok_intent))
    assert res1["status"] == "PAPER_FILLED"

    # 2. Exceeding max_lots_per_order (2 * 25 = 50) is blocked!
    oversize_intent = OrderIntent(
        client_order_id="ord_2",
        symbol="NIFTY25JAN24000CE",
        instrument_key="NSE_FO|123",
        exchange="NFO",
        side="SELL",
        quantity=100,
        order_type="MARKET",
        product="INTRADAY",
    )
    res2 = asyncio.run(executor.submit_order(oversize_intent))
    assert res2["status"] == "REJECTED_RISK"
    assert "max_lots" in res2["reason"]

    # 3. Kill switch halts trading immediately and downgrades to PAPER
    ks = asyncio.run(executor.trigger_kill_switch())
    assert ks["kill_switch_triggered"] is True
    res3 = asyncio.run(executor.submit_order(ok_intent))
    assert res3["status"] == "REJECTED_RISK"
    assert len(state.list_order_audit("sess_1")) == 3
