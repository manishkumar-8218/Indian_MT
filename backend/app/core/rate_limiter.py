import asyncio
from collections import deque
from dataclasses import dataclass
import time


@dataclass(frozen=True)
class RateLimitRule:
    window_seconds: float
    max_requests: int


class SlidingWindowGovernor:
    """Async multi-window sliding rate limiter preventing 429 bans across Upstox/Dhan/Angel."""

    def __init__(self, name: str, rules: list[RateLimitRule]) -> None:
        self.name = name
        self.rules = sorted(rules, key=lambda r: r.window_seconds)
        self._lock = asyncio.Lock()
        self._timestamps: deque[float] = deque()
        self._max_window = max((r.window_seconds for r in self.rules), default=1.0)

    def _prune(self, now: float) -> None:
        cutoff = now - self._max_window
        while self._timestamps and self._timestamps[0] <= cutoff:
            self._timestamps.popleft()

    async def acquire(self) -> None:
        while True:
            async with self._lock:
                now = time.monotonic()
                self._prune(now)
                wait_for = 0.0
                for rule in self.rules:
                    win_start = now - rule.window_seconds
                    # count timestamps inside this window
                    in_win = [t for t in self._timestamps if t > win_start]
                    if len(in_win) >= rule.max_requests:
                        oldest = in_win[len(in_win) - rule.max_requests]
                        needed = (oldest + rule.window_seconds) - now
                        if needed > wait_for:
                            wait_for = needed
                if wait_for <= 0.0:
                    self._timestamps.append(now)
                    return
            await asyncio.sleep(min(wait_for + 0.01, 5.0))

    def quota_status(self) -> dict:
        now = time.monotonic()
        self._prune(now)
        windows = []
        for rule in self.rules:
            win_start = now - rule.window_seconds
            used = sum(1 for t in self._timestamps if t > win_start)
            windows.append({
                "window_seconds": rule.window_seconds,
                "used": used,
                "limit": rule.max_requests,
            })
        return {"name": self.name, "windows": windows}
