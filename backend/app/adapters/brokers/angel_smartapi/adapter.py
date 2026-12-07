from typing import Any
import polars as pl

from app.core.rate_limiter import RateLimitRule
from app.core.types import to_paise
from app.ports.broker_port import HistoricalDownloadRequest, OrderIntent
from app.adapters.brokers.base import (
    BaseBrokerAdapter,
    iso_to_utc_us,
    iter_date_chunks,
    rows_to_options_df,
    rows_to_underlying_df,
)

ANGEL_INTERVAL_MAP = {
    "1m": "ONE_MINUTE",
    "3m": "THREE_MINUTE",
    "5m": "FIVE_MINUTE",
    "10m": "TEN_MINUTE",
    "15m": "FIFTEEN_MINUTE",
    "30m": "THIRTY_MINUTE",
    "1h": "ONE_HOUR",
    "1d": "ONE_DAY",
}


class AngelSmartAPIAdapter(BaseBrokerAdapter):
    """Angel One SmartAPI historical candle + order adapter."""

    provider_id = "angel_smartapi"
    display_name = "Angel One SmartAPI"
    rate_rules = [
        RateLimitRule(window_seconds=1.0, max_requests=3),
        RateLimitRule(window_seconds=60.0, max_requests=150),
    ]

    def __init__(self, client=None) -> None:
        super().__init__(client=client)
        self._order_instrument_cache: list[dict[str, Any]] | None = None

    def capabilities(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "display_name": self.display_name,
            "supports_equity_historical": True,
            "supports_expired_options": False,
            "supports_expired_futures": False,
            "supports_rolling_options": False,
            "supports_live_wss": True,
            "supports_orders": True,
            "required_fields": ["access_token", "api_key"],
        }

    @staticmethod
    def _headers(creds: dict[str, str]) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {creds.get('access_token', '')}",
            "X-PrivateKey": creds.get("api_key", ""),
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-UserType": "USER",
            "X-SourceID": "WEB",
        }

    async def fetch_instrument_master(self) -> pl.DataFrame:
        client = await self._http()
        resp = await client.get(
            "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json"
        )
        resp.raise_for_status()
        return pl.DataFrame(resp.json())

    async def resolve_order_instrument_key(self, symbol: str, exchange: str) -> str:
        if self._order_instrument_cache is None:
            self._order_instrument_cache = (await self.fetch_instrument_master()).to_dicts()
        target = symbol.strip().upper()
        exch_root = "BSE" if exchange.upper().startswith(("BSE", "BFO")) else "NSE"
        candidates = (target, f"{target}-EQ")
        for row in self._order_instrument_cache:
            trading_symbol = str(row.get("symbol") or row.get("tradingsymbol") or "").strip().upper()
            exch = str(row.get("exch_seg") or row.get("exchange") or "").strip().upper()
            token = row.get("token") or row.get("symboltoken") or row.get("exchange_token")
            if trading_symbol in candidates and exch.startswith(exch_root) and token:
                return str(token)
        raise ValueError(f"{symbol} was not found in the Angel One instrument master for {exchange}. Use the exact contract symbol or refresh instrument data.")

    async def fetch_historical_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        iv = ANGEL_INTERVAL_MAP.get(req.interval, "ONE_MINUTE")
        max_days = 28 if req.interval == "1m" else (90 if req.interval in ("5m", "15m") else 400)
        seg = f"{req.exchange}_{'INDEX' if req.asset_class == 'INDEX' else ('FO' if req.asset_class == 'FUT' else 'EQ')}"
        rows: list[dict[str, Any]] = []

        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, max_days):
            body = {
                "exchange": req.exchange,
                "symboltoken": str(req.instrument_key or req.symbol),
                "interval": iv,
                "fromdate": f"{c_start.isoformat()} 09:15",
                "todate": f"{c_end.isoformat()} 15:30",
            }
            payload = await self.request_json(
                "POST",
                "https://apiconnect.angelone.in/rest/secure/angelbroking/historical/v1/getCandleData",
                headers=self._headers(credentials),
                json_body=body,
            )
            for c in payload.get("data") or []:
                rows.append(
                    self.build_underlying_row(
                        symbol=req.symbol,
                        exchange=req.exchange,
                        segment=seg,
                        timeframe=req.interval,
                        ts_utc_us=iso_to_utc_us(c[0]),
                        open_px=c[1],
                        high_px=c[2],
                        low_px=c[3],
                        close_px=c[4],
                        volume=c[5],
                        oi=0,
                        source="angel_v1",
                    )
                )
        return rows_to_underlying_df(rows)

    async def fetch_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        iv = ANGEL_INTERVAL_MAP.get(req.interval, "ONE_MINUTE")
        opt_int8 = 1 if (req.option_type or "CE").upper() == "CE" else -1
        rows: list[dict[str, Any]] = []

        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, 28):
            body = {
                "exchange": "BFO" if req.exchange in ("BSE", "BFO") else "NFO",
                "symboltoken": str(req.instrument_key or ""),
                "interval": iv,
                "fromdate": f"{c_start.isoformat()} 09:15",
                "todate": f"{c_end.isoformat()} 15:30",
            }
            payload = await self.request_json(
                "POST",
                "https://apiconnect.angelone.in/rest/secure/angelbroking/historical/v1/getCandleData",
                headers=self._headers(credentials),
                json_body=body,
            )
            for c in payload.get("data") or []:
                rows.append({
                    "underlying": req.symbol.upper(),
                    "expiry": req.expiry or c_end,
                    "strike_paise": int(req.strike_paise or 0),
                    "option_type": opt_int8,
                    "timeframe": req.interval,
                    "ts_utc_us": iso_to_utc_us(c[0]),
                    "open_paise": to_paise(c[1]),
                    "high_paise": to_paise(c[2]),
                    "low_paise": to_paise(c[3]),
                    "close_paise": to_paise(c[4]),
                    "volume": int(c[5] or 0),
                    "oi": -1,
                    "iv_bps": -1,
                    "spot_paise": -1,
                    "source": "angel_v1",
                })
        return rows_to_options_df(rows)

    async def place_order(self, intent: OrderIntent, credentials: dict[str, str]) -> dict[str, Any]:
        exchange = {"NSE_INDEX": "NSE", "BSE_INDEX": "BSE", "NSE_FO": "NFO", "BSE_FO": "BFO"}.get(intent.exchange.upper(), intent.exchange.upper())
        body = {
            "variety": "NORMAL",
            "tradingsymbol": intent.symbol,
            "symboltoken": intent.instrument_key,
            "transactiontype": intent.side,
            "exchange": exchange,
            "ordertype": intent.order_type,
            "producttype": "INTRADAY" if intent.product == "INTRADAY" else "DELIVERY",
            "duration": "DAY",
            "price": str(round(intent.price_paise / 100.0, 2)),
            "quantity": str(intent.quantity),
        }
        return await self.request_json(
            "POST",
            "https://apiconnect.angelone.in/rest/secure/angelbroking/order/v1/placeOrder",
            headers=self._headers(credentials),
            json_body=body,
        )
