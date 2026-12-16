# RoadLog — Team and Development Agreement

## Ownership
- **Fyodor — Product owner:** roadmap, feature requirements, design direction, real-device testing, approval of major merges/deployments.
- **ChatGPT — Lead navigation engineer:** navigation architecture, GPS processing and route matching, route progress, guidance/instruction models (js/nav/*), routing algorithms, traffic calculations, data contracts, automated engine tests.
- **Claude — Lead application engineer:** UI, CSS, maps, search, saved locations, navigation menu, app lifecycle/wiring, voice integration, incident UI, front-end integration, browser tests and deployment. Shared routing/reroute/road-data changes require coordination and review.
- **Grok — Independent auditor:** code/architecture review, security, performance and regression audits; no unapproved production changes.

Existing module contracts in NAV-CONTRACT.md, PHASE2-GUIDANCE.md and ARCHITECTURE.md remain authoritative unless deliberately revised. This agreement governs future coordination.

## Development rules
1. Start from current approved main and work on a named feature branch. Do not overwrite another developer's work; sync and inspect before editing.
2. Respect file ownership. Shared interfaces must be agreed, and changes crossing ownership must be isolated in small reviewable commits with explicit handoff.
3. Keep pure navigation modules free from UI, network or speech side effects where their contracts require it.
4. Preserve existing functionality, trip history and real/demo separation. No unapproved destructive migration.
5. Document interface changes, tests, edge cases, dependencies, known limitations and service/usage costs.
6. Run npm test and focused regression tests. For mobile UI/navigation, verify real interaction on phone or clearly distinguish browser simulation from real-device testing.
7. No simulated traffic portrayed as live. Unknown road data must stay unknown. Observed road signs and traffic lights do not replace posted signs or indicate live signal state.
8. Minimize driver interaction and sensitive location-data exposure. Privacy, moderation and provider licensing are architectural requirements.
9. Grok independently reviews significant changes where feasible. ChatGPT and Claude review each other's cross-boundary changes.
10. Product owner approves major merges and deployments. No force-pushing or discarding work to fix conflicts.
11. main is the integration branch; gh-pages is the currently identified public website branch. Publish only approved commits, verify the live site reflects the approved version, report exact branch/commit and limitations. This document does not authorize deployment.
12. Do not claim a milestone complete without its acceptance criteria. No silent roadmap or ownership changes.

## Handoff format
- Assignment / phase
- Repo, branch, base SHA and head SHA
- Summary and files changed
- Shared contracts affected and separate reviewable commits
- Automated/device test results (actual vs not run)
- Known limitations, open bugs and data dependencies
- Merge/deploy approval needed and suggested next steps

## Current handoff from Claude (Dec 16, 2026)
Branch: claude/nav-reliability.
Separate integration commit e27b72c2dde079be0b4f502cab625187f4aed0f8 changes js/app.js by 11 lines. It wires in reroute failure backoff, rejects a completed reroute if the vehicle is back on the old route, and requests road-data look-ahead points 600 m and 1.4 km ahead. The earlier commit changes shared navigation, routing, reroute and road-data modules and adds reliability tests. A stabilization test's expiry expectation changes to reflect the 30-minute road-data cache.

Review status: branch and diff confirmed by ChatGPT, no merge or test claims yet. Before integration, review cache expiry, geographical validity, request bounding/backoff, stale route handling, compatibility with current app navigation and all modified engine contracts. Run complete automated and device regression tests.

Pending live-site issue: search menu fix is on main, not yet on gh-pages as checked. Do not merge Claude's pending branch into the release just to publish the existing menu fix. Publish only the product-owner-approved version and verify it on the live phone site.
