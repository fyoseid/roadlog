# RoadLog — Team and Development Agreement

## Ownership
- **Fyodor — Product owner:** roadmap, requirements, design, device testing and approval of major merges/deployments.
- **Claude — Navigation engine and GPS reliability:** owns navigation engine, route contracts, guidance, road-data lookup/cache and rerouting.
- **ChatGPT — Application interface, maps, search and deployment:** owns UI, search, saved places, maps, app lifecycle and integration, CI and release verification.
- **Grok — Independent auditor:** code, architecture, safety/security, performance and regression audit; no unapproved production changes.

### File-level ownership
| File(s) | Primary owner |
|---|---|
| js/nav/guidance.js, instruction.js, matching.js, progress.js, provider.js | Claude |
| js/roadinfo.js, js/reroute.js, js/routing.js | Claude (including provider and cue wording) |
| js/geo.js, js/tracker.js, js/trip.js, js/sim.js | Claude |
| js/speech.js, js/voice.js | Claude (guidance/voice lifecycle contracts); ChatGPT owns UI controls |
| js/app.js | ChatGPT (integration); engine-wiring changes by Claude must be separate commits reviewed by ChatGPT |
| js/ui.js, js/sheets.js, css/app.css, index.html | ChatGPT |
| js/search.js, js/hours.js, js/places.js | ChatGPT |
| js/mapview.js, js/mapstyle.js | ChatGPT |
| js/store.js, js/stats.js, js/format.js | ChatGPT; coordinate trip data contract with Claude before changing |
| js/config.js | ChatGPT maintains file; Claude approves navigation/provider/threshold changes, ChatGPT approves UI/search endpoints |
| package.json, scripts/*, .github/workflows/*, .nojekyll | ChatGPT; coordinate new dependencies |
| tests/nav-*.test.js, tests/integration.test.js, tests/qa-scenarios.test.js, tests/reroute.test.js, tests/routing.test.js, tests/speech.test.js, tests/voice.test.js | Claude |
| tests/calc.test.js | Claude owns GPS/trip cases; ChatGPT owns storage/stats cases; coordinate shared edits |
| tests/stabilization.test.js | Shared: Claude engine/road-data cases, ChatGPT UI/saved-place/map cases; separate commits for cross-boundary edits |
| tests/search.test.js, tests/ui-stabilization.test.js | ChatGPT |
| docs/NAV-CONTRACT.md, docs/PHASE2-GUIDANCE.md | Claude; ChatGPT approves integration contract changes |
| docs/ARCHITECTURE.md, docs/ROADMAP.md, docs/TEAM.md, docs/PHONE-CHECKLIST.md, README.md | ChatGPT maintains; both review relevant sections; Fyodor approves roadmap/ownership changes |

This supersedes older role assignments in historical phase documentation; existing API contracts remain in force unless revised by agreement. Unlisted new files need a designated owner before editing.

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

Review status: ChatGPT independently reproduced 143/143 tests on the branch. Device checks and final integration approval remain pending. The cache, backoff and look-ahead remain in review. Before integration, review cache expiry, geographical validity, request bounding/backoff, stale route handling, compatibility with current app navigation and all modified engine contracts. Run complete automated and device regression tests.

Pending live-site issue: search menu fix is on main, not yet on gh-pages as checked. Do not merge Claude's pending branch into the release just to publish the existing menu fix. Publish only the product-owner-approved version and verify it on the live phone site.
