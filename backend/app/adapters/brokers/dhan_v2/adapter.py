import io
from typing import Any
import polars as pl

from app.core.rate_limiter import RateLimitRule
from app.core.types import to_paise
from app.ports.broker_port import HistoricalDownloadRequest, OrderIntent
from app.adapters.brokers.base import (
    BaseBrokerAdapter,
    iter_date_chunks,
    rows_to_options_df,
    rows_to_underlying_df,
)

DHAN_INTERVAL_MAP = {
    "1m": "1",
    "5m": "5",
    "15m": "15",
    "25m": "25",
    "1h": "60",
}


class DhanV2Adapter(BaseBrokerAdapter):
    """DhanHQ API v2 + Rolling Options (ATM±10 with IV, OI & Spot) adapter."""

    provider_id = "dhan_v2"
    display_name = "DhanHQ API v2 (+ Rolling Options IV/OI)"
    rate_rules = [
        RateLimitRule(window_seconds=1.0, max_requests=5),
        RateLimitRule(window_seconds=86400.0, max_requests=95000),
    ]

    def __init__(self, client=None) -> None:
        super().__init__(client=client)
        self._order_instrument_cache: list[dict[str, Any]] | None = None

    def capabilities(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "display_name": self.display_name,
            "supports_equity_historical": True,
            "supports_expired_options": True,
            "supports_expired_futures": True,
            "supports_rolling_options": True,
            "supports_live_wss": True,
            "supports_orders": True,
            "required_fields": ["access_token", "client_id"],
        }

    @staticmethod
    def _headers(creds: dict[str, str]) -> dict[str, str]:
        return {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "access-token": creds.get("access_token", ""),
        }

    async def fetch_instrument_master(self) -> pl.DataFrame:
        client = await self._http()
        resp = await client.get("https://images.dhan.co/api-data/api-scrip-master.csv")
        resp.raise_for_status()
        return pl.read_csv(io.BytesIO(resp.content), ignore_errors=True)

    async def resolve_order_instrument_key(self, symbol: str, exchange: str) -> str:
        if self._order_instrument_cache is None:
            self._order_instrument_cache = (await self.fetch_instrument_master()).to_dicts()
        target = symbol.strip().upper()
        exchange_root = "BSE" if exchange.upper().startswith(("BSE", "BFO")) else "NSE"
        for row in self._order_instrument_cache:
            trading_symbol = str(row.get("SEM_TRADING_SYMBOL") or row.get("trading_symbol") or "").strip().upper()
            custom_symbol = str(row.get("SEM_CUSTOM_SYMBOL") or "").strip().upper()
            exch = str(row.get("SEM_EXM_EXCH_ID") or row.get("exchange") or "").strip().upper()
            security_id = row.get("SEM_SMST_SECURITY_ID") or row.get("security_id")
            matches_symbol = target in (trading_symbol, custom_symbol)
            if matches_symbol and exch.startswith(exchange_root) and security_id:
                return str(security_id)
        raise ValueError(f"{symbol} was not found in the Dhan instrument master for {exchange}. Use the exact contract symbol or refresh instrument data.")

    async def fetch_historical_underlying(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        is_daily = req.interval == "1d"
        endpoint = "https://api.dhan.co/v2/charts/historical" if is_daily else "https://api.dhan.co/v2/charts/intraday"
        seg = "NSE_FNO" if req.asset_class == "FUT" else ("IDX_I" if req.asset_class == "INDEX" else f"{req.exchange}_EQ")
        inst = "FUTIDX" if req.asset_class == "FUT" else ("INDEX" if req.asset_class == "INDEX" else "EQUITY")
        rows: list[dict[str, Any]] = []

        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, 365 if is_daily else 90):
            body: dict[str, Any] = {
                "securityId": str(req.instrument_key or req.symbol),
                "exchangeSegment": seg,
                "instrument": inst,
                "oi": True,
                "fromDate": c_start.isoformat() if is_daily else f"{c_start.isoformat()} 09:15:00",
                "toDate": c_end.isoformat() if is_daily else f"{c_end.isoformat()} 15:30:00",
            }
            if not is_daily:
                body["interval"] = DHAN_INTERVAL_MAP.get(req.interval, "1")
            payload = await self.request_json("POST", endpoint, headers=self._headers(credentials), json_body=body)
            ts_list = payload.get("timestamp", [])
            opens = payload.get("open", [])
            highs = payload.get("high", [])
            lows = payload.get("low", [])
            closes = payload.get("close", [])
            vols = payload.get("volume", [])
            ois = payload.get("open_interest", [])
            for i, ts_sec in enumerate(ts_list):
                rows.append(
                    self.build_underlying_row(
                        symbol=req.symbol,
                        exchange=req.exchange,
                        segment="NSE_INDEX" if req.asset_class == "INDEX" else ("NSE_FO" if req.asset_class == "FUT" else "NSE_EQ"),
                        timeframe=req.interval,
                        ts_utc_us=int(ts_sec) * 1_000_000,
                        open_px=opens[i],
                        high_px=highs[i],
                        low_px=lows[i],
                        close_px=closes[i],
                        volume=vols[i] if i < len(vols) else 0,
                        oi=ois[i] if i < len(ois) else 0,
                        source="dhan_v2",
                    )
                )
        return rows_to_underlying_df(rows)

    async def fetch_historical_options(
        self, req: HistoricalDownloadRequest, credentials: dict[str, str]
    ) -> pl.DataFrame:
        """Fetch Dhan Rolling Options (includes IV, OI, Spot & dynamic Strike)."""
        side_str = "CALL" if (req.option_type or "CE").upper() == "CE" else "PUT"
        side_key = "ce" if side_str == "CALL" else "pe"
        opt_int8 = 1 if side_str == "CALL" else -1
        rows: list[dict[str, Any]] = []

        for c_start, c_end in iter_date_chunks(req.from_date, req.to_date, 30):
            body = {
                "exchangeSegment": "BSE_FNO" if req.exchange in ("BSE", "BFO") else "NSE_FNO",
                "interval": DHAN_INTERVAL_MAP.get(req.interval, "1"),
                "securityId": str(req.instrument_key or "13"),
                "instrument": "OPTIDX",
                "expiryFlag": "WEEK",
                "expiryCode": 1,
                "strike": req.rolling_strike or "ATM",
                "drvOptionType": side_str,
                "requiredData": ["open", "high", "low", "close", "iv", "volume", "strike", "oi", "spot"],
                "fromDate": c_start.isoformat(),
                "toDate": c_end.isoformat(),
            }
            payload = await self.request_json(
                "POST",
                "https://api.dhan.co/v2/charts/rollingoption",
                headers=self._headers(credentials),
                json_body=body,
            )
            block = payload.get("data", {}).get(side_key) or payload.get("data", {})
            if not isinstance(block, dict):
                continue
            ts_list = block.get("timestamp", [])
            opens = block.get("open", [])
            highs = block.get("high", [])
            lows = block.get("low", [])
            closes = block.get("close", [])
            vols = block.get("volume", [])
            ois = block.get("oi", [])
            ivs = block.get("iv", [])
            spots = block.get("spot", [])
            strikes = block.get("strike", [])
            for i, ts_sec in enumerate(ts_list):
                strike_px = strikes[i] if i < len(strikes) else (req.strike_paise or 0) / 100.0
                iv_val = ivs[i] if i < len(ivs) and ivs[i] is not None else None
                spot_val = spots[i] if i < len(spots) and spots[i] is not None else None
                rows.append({
                    "underlying": req.symbol.upper(),
                    "expiry": req.expiry or c_end,
                    "strike_paise": to_paise(strike_px) or 0,
                    "option_type": opt_int8,
                    "timeframe": req.interval,
                    "ts_utc_us": int(ts_sec) * 1_000_000,
                    "open_paise": to_paise(opens[i]),
                    "high_paise": to_paise(highs[i]),
                    "low_paise": to_paise(lows[i]),
                    "close_paise": to_paise(closes[i]),
                    "volume": int(vols[i] or 0) if i < len(vols) else 0,
                    "oi": int(ois[i]) if i < len(ois) and ois[i] is not None else -1,
                    "iv_bps": int(round(float(iv_val) * 100.0)) if iv_val is not None else -1,
                    "spot_paise": to_paise(spot_val) if spot_val is not None else -1,
                    "source": "dhan_rolling",
                })
        return rows_to_options_df(rows)

    async def place_order(self, intent: OrderIntent, credentials: dict[str, str]) -> dict[str, Any]:
        segment = {
            "NFO": "NSE_FNO", "NSE_FO": "NSE_FNO", "BFO": "BSE_FNO", "BSE_FO": "BSE_FNO",
            "NSE_INDEX": "IDX_I", "BSE_INDEX": "IDX_I", "BSE": "BSE_EQ",
        }.get(intent.exchange.upper(), "NSE_EQ")
        body = {
            "dhanClientId": credentials.get("client_id", ""),
            "correlationId": intent.client_order_id,
            "transactionType": intent.side,
            "exchangeSegment": segment,
            "productType": "INTRADAY" if intent.product == "INTRADAY" else "CNC",
            "orderType": intent.order_type,
            "validity": "DAY",
            "securityId": intent.instrument_key,
            "quantity": intent.quantity,
            "price": round(intent.price_paise / 100.0, 2),
            "triggerPrice": round(intent.trigger_price_paise / 100.0, 2),
        }
        return await self.request_json(
            "POST", "https://api.dhan.co/v2/orders", headers=self._headers(credentials), json_body=body
        )
