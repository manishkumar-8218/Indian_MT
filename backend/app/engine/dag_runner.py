from typing import Any
import polars as pl

from app.engine.backtester import (
    StrategySessionVM,
    _hhmm_to_minutes,
    _index_options_by_ts,
    _ts_to_ist_dt,
    compute_backtest_metrics,
    downsample_equity,
)
from app.engine.friction import FrictionConfig
from app.engine.strategy_spec import StrategyDagSpec


class DagSessionRunner:
    """Streaming-capable multi-strategy DAG coordinator."""

    def __init__(self, dag: StrategyDagSpec, friction: FrictionConfig | None = None) -> None:
        self.dag = dag
        self.root_set = set(dag.root_ids)
        self.vms: dict[str, StrategySessionVM] = {
            s.id: StrategySessionVM(s, friction=friction, active_on_start=(s.id in self.root_set))
            for s in dag.strategies
        }
        self.edges_by_source: dict[str, list] = {}
        for edge in dag.edges:
            self.edges_by_source.setdefault(edge.source_id, []).append(edge)
        self.combined_equity: list[dict[str, Any]] = []

    def step_batch(self, spot_df: pl.DataFrame, options_df: pl.DataFrame) -> None:
        opt_by_ts = _index_options_by_ts(options_df)
        for row in spot_df.sort("ts_utc_us").iter_rows(named=True):
            ts = int(row["ts_utc_us"])
            spot_px = int(row["close_paise"])
            dt = _ts_to_ist_dt(ts)
            mins = dt.hour * 60 + dt.minute

            total_mtm_now = 0
            for sid, vm in self.vms.items():
                emitted = vm.on_bar(ts, spot_px, opt_by_ts, row)
                if vm.equity_curve and vm.equity_curve[-1]["ts_utc_us"] == ts:
                    total_mtm_now += vm.equity_curve[-1]["net_paise"]

                for edge in self.edges_by_source.get(sid, []):
                    target_vm = self.vms.get(edge.target_id)
                    if not target_vm or target_vm.active:
                        continue
                    edge_event = f"{edge.trigger}:{edge.source_leg_id}" if edge.source_leg_id else edge.trigger
                    if edge_event in emitted:
                        target_vm.activate()
                    elif edge.trigger == "ON_MTM_LE" and vm.cumulative_net_paise <= edge.threshold_paise:
                        target_vm.activate()
                    elif edge.trigger == "ON_MTM_GE" and vm.cumulative_net_paise >= edge.threshold_paise:
                        target_vm.activate()
                    elif edge.trigger == "ON_TIME" and edge.trigger_time and mins >= _hhmm_to_minutes(edge.trigger_time):
                        target_vm.activate()

            self.combined_equity.append({"ts_utc_us": ts, "net_paise": total_mtm_now})

    def finalize(self) -> dict[str, Any]:
        for vm in self.vms.values():
            vm._finalize_current_day()
        all_trades: list[dict[str, Any]] = []
        for vm in self.vms.values():
            all_trades.extend(vm.trades)
        all_trades.sort(key=lambda t: t["entry_ts_us"])
        return {
            "metrics": compute_backtest_metrics(all_trades, self.combined_equity),
            "trades": all_trades,
            "equity": downsample_equity(self.combined_equity),
        }


def run_dag_backtest(
    dag: StrategyDagSpec,
    spot_df: pl.DataFrame,
    options_df: pl.DataFrame,
    friction: FrictionConfig | None = None,
) -> dict[str, Any]:
    """Execute connected multi-strategy DAGs (chained via SL/Target/MTM/Time edges or blended)."""
    runner = DagSessionRunner(dag, friction=friction)
    runner.step_batch(spot_df, options_df)
    return runner.finalize()
