from app.adapters.brokers.base import BaseBrokerAdapter
from app.adapters.brokers.upstox_v3.adapter import UpstoxV3Adapter
from app.adapters.brokers.dhan_v2.adapter import DhanV2Adapter
from app.adapters.brokers.angel_smartapi.adapter import AngelSmartAPIAdapter


class BrokerRegistry:
    """Plugin registry for 1-click switchable broker adapters."""

    def __init__(self) -> None:
        self._adapters: dict[str, BaseBrokerAdapter] = {}

    def register(self, adapter: BaseBrokerAdapter) -> None:
        self._adapters[adapter.provider_id] = adapter

    def get(self, provider_id: str) -> BaseBrokerAdapter:
        if provider_id not in self._adapters:
            raise KeyError(f"Unknown broker adapter '{provider_id}'")
        return self._adapters[provider_id]

    def list_ids(self) -> list[str]:
        return list(self._adapters.keys())

    def list_capabilities(self) -> list[dict]:
        return [
            {**a.capabilities(), "quota": a.governor.quota_status()}
            for a in self._adapters.values()
        ]

    @classmethod
    def default(cls) -> "BrokerRegistry":
        reg = cls()
        reg.register(UpstoxV3Adapter())
        reg.register(DhanV2Adapter())
        reg.register(AngelSmartAPIAdapter())
        return reg
