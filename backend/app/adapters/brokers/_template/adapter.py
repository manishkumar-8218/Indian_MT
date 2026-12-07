"""Template for adding a new broker adapter (e.g. Zerodha Kite, Fyers) without editing core code."""

from typing import Any
import polars as pl
from app.core.rate_limiter import RateLimitRule
from app.ports.broker_port import HistoricalDownloadRequest, OrderIntent
from app.adapters.brokers.base import BaseBrokerAdapter


class TemplateBrokerAdapter(BaseBrokerAdapter):
    provider_id = "new_broker_id"
    display_name = "New Broker Display Name"
    rate_rules = [RateLimitRule(window_seconds=1.0, max_requests=3)]

    def capabilities(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "display_name": self.display_name,
            "supports_equity_historical": True,
            "supports_expired_options": False,
            "supports_rolling_options": False,
            "supports_live_wss": False,
            "supports_orders": False,
            "required_fields": ["access_token"],
        }

    async def fetch_instrument_master(self) -> pl.DataFrame:
        raise NotImplementedError

    async def fetch_historical_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        raise NotImplementedError

    async def fetch_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        raise NotImplementedError

    async def place_order(self, intent: OrderIntent, credentials: dict[str, str]) -> dict[str, Any]:
        raise NotImplementedError
