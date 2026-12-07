import asyncio
import pytest

from app.core.rate_limiter import RateLimitRule, SlidingWindowGovernor


def test_rate_governor_enforces_burst_window_and_tracks_usage():
    gov = SlidingWindowGovernor(
        name="upstox_test",
        rules=[
            RateLimitRule(window_seconds=1.0, max_requests=2),
            RateLimitRule(window_seconds=60.0, max_requests=100),
        ],
    )

    async def run():
        t0 = asyncio.get_running_loop().time()
        await gov.acquire()
        await gov.acquire()
        # 3rd request within 1s must wait ~1s
        await gov.acquire()
        elapsed = asyncio.get_running_loop().time() - t0
        return elapsed

    elapsed = asyncio.run(run())
    assert elapsed >= 0.85
    status = gov.quota_status()
    assert status["name"] == "upstox_test"
    assert status["windows"][1]["used"] == 3
    assert status["windows"][1]["limit"] == 100
