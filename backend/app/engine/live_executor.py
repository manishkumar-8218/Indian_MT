from collections import deque
from dataclasses import asdict, dataclass
import time
from typing import Any

from app.adapters.brokers.registry import BrokerRegistry
from app.adapters.storage.sqlite_state import SQLiteStateStore
from app.core.secrets import SecretVault
from app.ports.broker_port import OrderIntent


@dataclass
class RiskConfig:
    mode: str = "PAPER"  # "PAPER" | "SANDBOX_1CR" | "OPENALGO_LIVE" | "PYTHON_LIVE" | "RUST_LIVE"
    max_lots_per_order: int = 10
    lot_size: int = 25
    max_orders_per_minute: int = 15
    max_daily_loss_paise: int = 500000
    stale_tick_cutoff_ms: int = 5000


class LiveExecutor:
    """Python Paper + Live Execution coordinator guarded by an immutable Pre-Trade Risk Firewall."""

    def __init__(
        self,
        *,
        config: RiskConfig,
        state: SQLiteStateStore,
        registry: BrokerRegistry | None = None,
        secrets: SecretVault | None = None,
        session_id: str = "default_session",
    ) -> None:
        self.config = config
        self.state = state
        self.registry = registry
        self.secrets = secrets
        self.session_id = session_id
        self.kill_switch_triggered = False
        self.daily_mtm_paise = 0
        self.last_tick_ms: int | None = None
        self._order_timestamps: deque[float] = deque()

    def record_tick(self, ts_ms: int) -> None:
        self.last_tick_ms = ts_ms

    def _check_risk(self, intent: OrderIntent) -> str | None:
        if self.kill_switch_triggered:
            return "kill_switch_triggered: execution halted"
        max_qty = self.config.max_lots_per_order * max(1, self.config.lot_size)
        if intent.quantity > max_qty:
            return f"max_lots_per_order breached: qty {intent.quantity} > {max_qty}"
        if self.daily_mtm_paise <= -abs(self.config.max_daily_loss_paise):
            return f"max_daily_loss breached: {self.daily_mtm_paise} <= -{abs(self.config.max_daily_loss_paise)}"

        now = time.monotonic()
        while self._order_timestamps and now - self._order_timestamps[0] > 60.0:
            self._order_timestamps.popleft()
        if len(self._order_timestamps) >= self.config.max_orders_per_minute:
            return "max_orders_per_minute circuit breaker tripped"

        if self.last_tick_ms is not None:
            age_ms = int(time.time() * 1000) - self.last_tick_ms
            if age_ms > self.config.stale_tick_cutoff_ms:
                return f"stale_tick: feed delayed by {age_ms} ms"
        return None

    def check_external_risk(
        self,
        *,
        quantity: int,
        client_order_id: str,
        mode_label: str,
        payload: dict[str, Any],
    ) -> str | None:
        """Apply unified Pre-Trade Risk Firewall checks to delegated (e.g. OpenAlgo) orders."""
        synthetic = OrderIntent(
            client_order_id=client_order_id,
            symbol=str(payload.get("symbol") or payload.get("underlying") or "MULTI"),
            instrument_key=str(payload.get("instrument_key") or ""),
            exchange=str(payload.get("exchange") or "NSE"),
            side=str(payload.get("action") or "BUY"),
            quantity=max(1, int(quantity)),
            order_type=str(payload.get("pricetype") or "MARKET"),
            product=str(payload.get("product") or "MIS"),
        )
        err = self._check_risk(synthetic)
        if err:
            audit_id = f"{client_order_id}_{int(time.time() * 1000)}"
            self.state.record_order_audit(
                session_id=self.session_id,
                client_order_id=audit_id,
                mode=mode_label,
                payload=payload,
                response={"status": "REJECTED_RISK", "reason": err},
            )
            return err
        self._order_timestamps.append(time.monotonic())
        return None

    async def submit_order(self, intent: OrderIntent, profile_id: str | None = None) -> dict[str, Any]:
        err = self._check_risk(intent)
        audit_id = f"{intent.client_order_id}_{int(time.time() * 1000)}"
        if err:
            resp = {"status": "REJECTED_RISK", "reason": err}
            self.state.record_order_audit(
                session_id=self.session_id,
                client_order_id=audit_id,
                mode=self.config.mode,
                payload=asdict(intent),
                response=resp,
            )
            return resp

        self._order_timestamps.append(time.monotonic())
        if self.config.mode == "PAPER":
            resp = {"status": "PAPER_FILLED", "client_order_id": intent.client_order_id, "qty": intent.quantity}
        elif self.config.mode == "PYTHON_LIVE":
            if not self.registry or not self.secrets or not profile_id:
                resp = {"status": "ERROR", "reason": "No active execution broker configured"}
            else:
                profile = next((p for p in self.state.list_broker_profiles() if p["id"] == profile_id), None)
                if not profile:
                    resp = {"status": "ERROR", "reason": f"Unknown profile {profile_id}"}
                else:
                    adapter = self.registry.get(profile["provider"])
                    creds = self.secrets.get_credentials(profile_id)
                    resp = await adapter.place_order(intent, creds)
        else:
            resp = {
                "status": "DELEGATED_TO_RUST_DAEMON",
                "note": "Forward intent over local socket to engine-rust mt-live-exec daemon.",
            }

        self.state.record_order_audit(
            session_id=self.session_id,
            client_order_id=audit_id,
            mode=self.config.mode,
            payload=asdict(intent),
            response=resp,
        )
        return resp

    async def trigger_kill_switch(self) -> dict[str, Any]:
        self.kill_switch_triggered = True
        self.config.mode = "PAPER"
        return {
            "mode": self.config.mode,
            "kill_switch_triggered": self.kill_switch_triggered,
        }
