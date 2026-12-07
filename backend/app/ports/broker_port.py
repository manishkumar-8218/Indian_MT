from dataclasses import dataclass
from datetime import date
from typing import Any, Protocol
import polars as pl

from app.core.rate_limiter import RateLimitRule


@dataclass(frozen=True)
class HistoricalDownloadRequest:
    asset_class: str  # "EQ" | "INDEX" | "FUT" | "OPT"
    symbol: str
    exchange: str  # "NSE" | "BSE" | "NFO" | "BFO" | "MCX"
    interval: str  # "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "1d"
    from_date: date
    to_date: date
    instrument_key: str | None = None
    expiry: date | None = None
    strike_paise: int | None = None
    option_type: str | None = None  # "CE" | "PE"
    rolling_strike: str | None = None  # e.g. "ATM", "ATM+1", "ATM-2" (Dhan)


@dataclass(frozen=True)
class OrderIntent:
    client_order_id: str
    symbol: str
    instrument_key: str
    exchange: str
    side: str  # "BUY" | "SELL"
    quantity: int
    order_type: str  # "MARKET" | "LIMIT" | "SL" | "SL-M"
    product: str  # "INTRADAY" | "DELIVERY" | "MARGIN"
    price_paise: int = 0
    trigger_price_paise: int = 0
    tag: str = "indian_mt"


class BrokerPort(Protocol):
    """Strict Hexagonal Port every broker plugin (Upstox, Dhan, Angel, Kite) implements."""

    provider_id: str
    display_name: str
    rate_rules: list[RateLimitRule]

    def capabilities(self) -> dict[str, Any]:
        ...

    async def fetch_instrument_master(self) -> pl.DataFrame:
        ...

    async def fetch_historical_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        ...

    async def fetch_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        ...

    async def place_order(
        self, intent: OrderIntent, credentials: dict[str, str]
    ) -> dict[str, Any]:
        ...
