import asyncio
from datetime import date, datetime, timedelta, timezone
from typing import Any
import httpx
import polars as pl

from app.core.rate_limiter import RateLimitRule, SlidingWindowGovernor
from app.core.types import to_paise


def iter_date_chunks(from_date: date, to_date: date, max_days: int) -> list[tuple[date, date]]:
    """Split [from_date, to_date] into inclusive chunks of at most `max_days`."""
    chunks: list[tuple[date, date]] = []
    cur = from_date
    step = timedelta(days=max(1, max_days) - 1)
    while cur <= to_date:
        end = min(cur + step, to_date)
        chunks.append((cur, end))
        cur = end + timedelta(days=1)
    return chunks


def iso_to_utc_us(ts_str: str) -> int:
    """Parse ISO8601 timestamp (e.g. '2025-01-15T09:15:00+05:30') to UTC microseconds."""
    dt = datetime.fromisoformat(ts_str)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.astimezone(timezone.utc).timestamp() * 1_000_000)


def rows_to_underlying_df(rows: list[dict[str, Any]]) -> pl.DataFrame:
    if not rows:
        return pl.DataFrame()
    return pl.DataFrame(rows).sort("ts_utc_us").unique(subset=["ts_utc_us"], keep="last")


def rows_to_options_df(rows: list[dict[str, Any]]) -> pl.DataFrame:
    if not rows:
        return pl.DataFrame()
    return (
        pl.DataFrame(rows)
        .with_columns(pl.col("option_type").cast(pl.Int8))
        .sort(["expiry", "strike_paise", "option_type", "ts_utc_us"])
        .unique(subset=["underlying", "expiry", "strike_paise", "option_type", "ts_utc_us"], keep="last")
    )


class BaseBrokerAdapter:
    """Shared HTTP retry, sliding-window rate governance, and canonical bar normalization."""

    provider_id: str = ""
    display_name: str = ""
    rate_rules: list[RateLimitRule] = []

    def __init__(self, client: httpx.AsyncClient | None = None) -> None:
        self._client = client
        self.governor = SlidingWindowGovernor(self.provider_id, self.rate_rules)

    async def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=30.0)
        return self._client

    async def request_json(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        retries: int = 3,
    ) -> dict[str, Any]:
        client = await self._http()
        backoff = 1.0
        for attempt in range(retries + 1):
            await self.governor.acquire()
            resp = await client.request(
                method, url, headers=headers, params=params, json=json_body
            )
            if resp.status_code == 429 and attempt < retries:
                await asyncio.sleep(backoff)
                backoff *= 2.0
                continue
            resp.raise_for_status()
            return resp.json()
        raise RuntimeError(f"{self.provider_id} failed after {retries} retries on {url}")

    @staticmethod
    def build_underlying_row(
        *,
        symbol: str,
        exchange: str,
        segment: str,
        timeframe: str,
        ts_utc_us: int,
        open_px: float,
        high_px: float,
        low_px: float,
        close_px: float,
        volume: int,
        oi: int,
        source: str,
        is_adjusted: bool = False,
    ) -> dict[str, Any]:
        return {
            "symbol": symbol,
            "exchange": exchange,
            "segment": segment,
            "timeframe": timeframe,
            "ts_utc_us": ts_utc_us,
            "open_paise": to_paise(open_px),
            "high_paise": to_paise(high_px),
            "low_paise": to_paise(low_px),
            "close_paise": to_paise(close_px),
            "volume": int(volume or 0),
            "oi": int(oi or 0),
            "is_adjusted": is_adjusted,
            "source": source,
        }
