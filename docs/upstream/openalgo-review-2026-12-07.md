# OpenAlgo upstream review — 2026-12-07

## Scope and method

Reviewed the official `marketcalls/openalgo` releases and issue tracker on 2026-12-07, then compared the reported topics with the OpenAlgo snapshot bundled in this repository. This is a triage report, not a blanket recommendation to merge upstream code. No upstream code was copied or merged as part of this review.

## Snapshot comparison

- Bundled OpenAlgo reports version **2.0.3.6** in `openalgo/utils/version.py`.
- Upstream's latest release is **2.0.4.1**, published 2026-12-07. It includes 86 commits after 2.0.4.0. Main additions include Claude Code/Codex agent engines, agent bots with individual memory, skills, journals and limits, attachments, usage ledger/monthly spend cap, API key removal, and broker fixes. Most of the agent work is outside Indian MT's current product scope. The API key removal and broker fixes deserve targeted review before any vendor sync.
- Release **2.0.4.0** (2026-12-02) reports React frontend hardening, a React Doctor CI gate, seven dependency advisories fixed, stop-loss modification/cancellation, safer contract refresh behavior, and exchange timestamps for Zerodha quotes. These are higher-priority candidates to compare against the bundled frontend and broker adapters.

## Issue and feature triage

| Upstream item | State / takeaway | Indian MT relevance | Recommendation |
| --- | --- | --- | --- |
| [#2445 PostgreSQL support](https://github.com/marketcalls/openalgo/issues/2445) | Open feature request asking whether container deployments support PostgreSQL; linked to #2326. | Indian MT control-plane state currently uses SQLite, while the market-data vault uses Parquet/DuckDB. | Track for multi-user/container scale. Do not switch databases without a migration, backup, and deployment plan. |
| [#2434 Scalper MTM calculation](https://github.com/marketcalls/openalgo/issues/2434) | Closed via #2437; partial exits followed by position additions could re-price earlier exits and drift MTM. | Relevant to any OpenAlgo scalper/position display we embed. | Compare the upstream fix and regression case against the bundled source before changing the integration. |
| [#2366 Hybrid data and execution brokers](https://github.com/marketcalls/openalgo/issues/2366) | Open feature request for different streaming and order-execution brokers. | Indian MT already stores independent active-data and active-execution roles per broker profile (`is_active_data`, `is_active_exec`). | The need appears covered in Indian MT's own broker-profile layer. Verify end-to-end behavior and avoid duplicating broker-selection state in OpenAlgo. |
| [#2355 Flow scheduler SQLite lock](https://github.com/marketcalls/openalgo/issues/2355) | Closed via #2455 and included in releases after 2.0.3.4; a long-held SQLite write lock could stop scheduled flows until restart. | Bundled version is 2.0.3.6; source includes WAL and busy-timeout handling. | Likely already addressed in the bundled snapshot; preserve the regression scenario and confirm the relevant upstream fix is present before future upgrades. |
| [#2348 Strategy Deployer proposal](https://github.com/marketcalls/openalgo/issues/2348) | Community proposal for a form-based multi-leg strategy builder and scheduler. | Strong overlap with Indian MT's multi-leg strategy builder, payoff, backtesting, and execution workspaces. | Track as product research. Compare lifecycle, leg triggers, scheduling, and live risk controls; adopt only missing user-facing capabilities. |
| [#2340 Orderflow Footprint Chart](https://github.com/marketcalls/openalgo/issues/2340) | Feature request for order-flow footprint visualization. | Potential charting enhancement; depends on availability and quality of broker tick/depth data. | Defer until source data granularity, historical coverage, and performance costs are verified. |

## Recommended order of work

1. Review 2.0.4.0 frontend/security changes and 2.0.4.1 secret-removal changes in focused diffs; do not wholesale-copy upstream.
2. Compare broker fixes with Indian MT's existing adapters and the supported broker matrix; prioritize order/quote correctness and tests for broker-specific edge cases.
3. Check whether the 2.0.3.6 bundle contains the #2437 MTM and #2455 scheduler fixes; add regression cases to Indian MT only if those subsystems are used.
4. Keep independent broker roles in Indian MT's broker-profile model as the source of truth; map OpenAlgo's selected account carefully at its bridge boundary.
5. Revisit PostgreSQL only when multi-user deployment is an active requirement. Keep strategy-deployer and footprint requests in the product backlog until scoped against current Indian MT features.

## Branch and update workflow

This report is stored on the `openalgo-upstream` branch. For each user-requested review, compare the current official release, notable commits, open/closed issues, and discussions against the bundled snapshot; append a dated report; then cherry-pick or merge only reviewed, compatible changes. Do not automatically import upstream releases or treat issue reports as confirmed bugs in Indian MT.

## Sources

- [OpenAlgo releases](https://github.com/marketcalls/openalgo/releases)
- [OpenAlgo open issues](https://github.com/marketcalls/openalgo/issues)
- [Issue #2445](https://github.com/marketcalls/openalgo/issues/2445)
- [Issue #2434](https://github.com/marketcalls/openalgo/issues/2434) and [fix PR #2437](https://github.com/marketcalls/openalgo/pull/2437)
- [Issue #2366](https://github.com/marketcalls/openalgo/issues/2366)
- [Issue #2355](https://github.com/marketcalls/openalgo/issues/2355) and [fix PR #2455](https://github.com/marketcalls/openalgo/pull/2455)
- [Issue #2348](https://github.com/marketcalls/openalgo/issues/2348)
- [Issue #2340](https://github.com/marketcalls/openalgo/issues/2340)
