# RoadLog — Master Roadmap v2

Product owner: Fyodor Seid. Approved direction: reliable navigation, personalized routes, live traffic, community reporting and a native iPhone experience. RoadLog uses its own design language; reference apps inform functionality, not visual replication.

## Milestones
Estimates below are planning ranges, not deadlines. Each milestone requires tests, integration review, and product-owner acceptance.

| Phase | Scope | Status | Estimated focused effort |
|---|---|---|---|
| 1 | Navigation foundation: GPS, route progress, arrival, trip records, rerouting | Released | — |
| 2 | Turn-by-turn guidance: maneuvers, voice, HUD | Released | — |
| 2.1 | Stabilization and deployment | Current | 2–4 days |
| 3A | Map and road awareness | Planned | 4–7 days |
| 3B | Custom and intelligent routes | Planned | 5–10 days |
| 3C | Live traffic intelligence | Planned; provider dependent | 1–3 weeks |
| 3D | Community reporting | Planned; backend dependent | 1–2 weeks |
| 4 | Native iPhone experience | Planned | 3–6+ weeks |
| 5 | Production readiness and beta | Planned | 1–2+ weeks |

Phase 2.1 is not a replacement for the original Phase 3 roadmap. Phases 1 and 2 being released does not establish real-world device reliability.

## 2.1 — Stabilization (release gate)
- [x] Resolve main/gh-pages publication mismatch; confirm the actual live build and version.
- [ ] Search menu reliably dismisses with outside tap and Done; cancellation prevents stale search responses from reopening it.
- [ ] Fix missing addresses; use a truthful unavailable state when geocoding cannot resolve one.
- [ ] Verify save, rename, delete and revisit destinations, including dropped pins.
- [ ] Verify map fallback, GPS loss/recovery, voice sequence, arrival and demo/real trip separation on phone.
- [x] Review Claude's reliability branch and 30-minute road-data cache before integration.
- [x] Show a visible build ID and stamp the approved source SHA in deployment.
- [x] Run automated tests on every branch and PR; use a repeatable phone checklist before accepting this milestone.

> **Status, Dec 17 2026 (Claude):** Phase 3 is complete except what needs a shared backend or legal review. Those items are still open in 3C (common backend) and 3D (legal check, shared backend, moderation). 3D reports are on-device only for now (owner's choice; `docs/REPORTS.md`). Local dedupe, expiry, rate limit and votes are done; cross-user moderation waits for the backend. Mapbox sign and limit flags are not yet confirmed on the owner's phone.

## 3A — Map and road awareness
- [x] Accurate mapped speed limits; show unknown for missing, conflicting, stale or conditional values.
- [x] Mapped stop signs, signals, yields and available road restrictions, with direction and location validation.
- [x] Road-data cache, request throttling, retry backoff and bounded memory (30-minute tile cache), with data age shown in the sign panel.
- [x] Expandable/collapsible upcoming-turn list and dismissible navigation menus.
- [x] Named saved places, search addresses, dropped pins, map symbol filters.

Acceptance: speed-limit and sign data remain clearly distinct from live traffic and live signal state. Never imply a traffic signal's present color or substitute map data for posted signs.

## 3B — Custom and intelligent routing
- [x] First select and document the routing provider, waypoint/avoidance support, cost and license. The public OSRM demo is prototype-only; do not promise unsupported exclusions.
- [x] Fastest and shortest alternatives, avoid highways/tolls where routing provider supports them, familiar routes.
- [x] Tap to add waypoints/stops; reorder and delete stops; save, rename and reload a custom route.
- [x] Reverse, out-and-back, and round-trip routes respecting one-way roads and routing restrictions.
- [x] Preview total distance, ETA, route differences, and preferences; retain chosen waypoints when rerouting.
- [x] Historical trip comparisons and time-of-day predictions with minimum sample sizes and uncertainty.

Acceptance: routing preferences must actually affect provider/route selection, not merely labels. Impossible or unsupported requests are explained; rerouting never silently drops required stops.

## 3C — Live traffic intelligence
- [ ] Agree once on common backend, hosting, privacy and approved cost budget for 3C, 3D and 4 before committing to a provider.
- [x] Select a traffic-aware provider after reviewing coverage, licensing, costs, availability and privacy.
- [x] Traffic segments: free-flow, moderate, heavy, severe, unknown.
- [x] Distinguish baseline ETA from traffic-adjusted ETA; show additional delay and data freshness.
- [x] Compare alternative routes and offer meaningful time savings, with cooldown/hysteresis against repeated switching.
- [x] Preserve safe offline/degraded routing when traffic service fails.

Acceptance: real traffic claims require real provider observations. OSRM prototype estimates are not live traffic; synthetic fixtures are explicitly marked demo. Do not represent estimated delays as guarantees.

## 3D — Community reporting
- [ ] Before implementation, verify relevant legal constraints and App Store policies for police/speed-check reporting, privacy and moderation.
- [x] Report police/speed-check sightings, crashes, congestion, roadwork, hazards and closures.
- [x] Incident categories, map markers, timestamps, confirmation and outdated-report options.
- [~] Deduplicate events, expire by category, validate proximity, apply confidence, rate limits and moderation.
- [ ] Shared backend with scoped access and privacy controls; do not publish reporter identity or their trip history.
- [x] Passenger/voice-first or parked reporting to minimize driver distraction.

Acceptance: reports are clearly unverified when appropriate, cannot persist indefinitely, and never encourage speeding or unsafe behavior. Real community reporting requires a shared backend, not local-only storage.

## 4 — Native iPhone experience
- [ ] Decide whether to port the pure JS engine to Swift or reuse it; the regression suite defines required behavior.
- Foreground web navigation cannot guarantee background GPS or speech on screen lock. Native support is the intended resolution, subject to permissions and device tests.
- [ ] SwiftUI native UI and routing/map provider integration.
- [ ] Background GPS/location permissions, lock-screen navigation, audio interruptions, battery optimization.
- [ ] Live Activities/Dynamic Island, offline trip recording, cloud sync and secure accounts.
- [ ] Evaluate Apple Watch and CarPlay as later platform-dependent extensions.

Acceptance: device testing covers foreground/background, location permission states, loss of signal and privacy choices. Platform entitlements and App Store requirements must be verified.

## 5 — Production readiness
- [ ] Replace prototype public services with permitted production-capable infrastructure.
- [ ] Data retention, security, privacy, service budgets, monitoring, crash reports and availability.
- [ ] Automated regression suite and private beta; App Store preparation.

## Immediate release notes (Dec 16, 2026)
- main: 8ca495fb (search-menu fix).
- gh-pages: b6d20090 (three commits behind as checked; not deployed by this document).
- Claude's branch claude/nav-reliability is two commits ahead of main, pending review. Its separate app.js wiring commit e27b72c changes 11 lines (6 additions and 5 deletions), including reroute success/failure reporting, stale-reroute rejection and road-data look-ahead. The stabilization test adjusts cache-expiry expectations for the new 30-minute cache. Claude owns navigation modules; ChatGPT reviews the isolated application wiring and verifies integration. Independent test run: 143/143 passed; real-phone and final integration review pending. See TEAM.md.
- No application code or deployment was changed by this roadmap.
