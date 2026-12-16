# Navigation data contract

Status: implemented Phase 1 contract, with stabilization updates. Product owner approval is required before release.

Goal: one provider-neutral shape, so OSRM today and Apple MapKit (`MKRoute`) later both map into it,
and trip memory (`trip.js`, `store.js`, `stats.js`) never sees provider details.

## Conventions
- Coordinates are `[lat, lon]` arrays (as the app uses today). Distances in metres, durations in seconds, times in epoch ms.
- Enums are lower_snake_case strings, never provider strings.

## Route
```js
Route = {
  id: string,                    // stable within a RouteSet, e.g. 'r0'
  provider: 'osrm' | 'mapkit' | string,
  trafficAware: boolean,         // false for OSRM: durations are free-flow estimates
  distanceM: number, durationS: number,
  summary: string,               // main road names, may be ''
  geometry: [lat, lon][],        // >= 2 points
  cumM: number[],                // same length as geometry, cumM[0] = 0, non-decreasing
  bounds: [[south, west], [north, east]],
  steps: Step[],                 // flattened across legs, in driving order
}
Step = {
  index: number,
  type: 'depart' | 'turn' | 'continue' | 'merge' | 'on_ramp' | 'off_ramp' | 'fork'
      | 'roundabout' | 'exit_roundabout' | 'end_of_road' | 'arrive',
  modifier: 'left' | 'slight_left' | 'sharp_left' | 'right' | 'slight_right' | 'sharp_right'
          | 'straight' | 'uturn' | null,
  location: [lat, lon],
  atM: number,                   // distance from route start to this maneuver, measured on geometry
  distanceM: number, durationS: number,   // of the stretch that follows the maneuver
  name: string, ref: string, destinations: string, exits: string,
  roundaboutExit: number | null, bearingAfter: number | null,
}
RouteSet = { routes: Route[] /* best first, length >= 1 */, origin: [lat, lon], destination: [lat, lon], requestedAt: number }
```

## Provider (js/nav/provider.js, ChatGPT)
```js
provider.route({origin, destination, alternatives: true, heading?: number, signal?: AbortSignal}) -> Promise<RouteSet>
// rejects with Error whose .code is 'timeout' | 'network' | 'no_route' | 'bad_response' | 'aborted'
```
Claude's `js/routing.js` keeps turn-instruction wording and spoken phrases (UI text) and calls the provider.
The provider validates and sorts returned routes by estimated duration, then distance.

## Progress (js/nav/progress.js + matching.js, ChatGPT)
```js
const nav = createNavigator(route, config)       // pure, no DOM, no timers
nav.update(fix, nowMs) -> NavState               // fix = {lat, lon, acc, speed, heading, t} or null for "no fix this second"
nav.setRoute(route)                              // after a reroute; keeps trip-independent state
NavState = {
  alongM, remainingM, remainingS, etaMs,
  stepIndex, toManeuverM, step, nextStep,        // the upcoming maneuver and the one after it
  snapped: [lat, lon] | null, offsetM: number | null,
  routeState: 'on_route' | 'uncertain' | 'off_route',
  gps: 'ok' | 'weak' | 'lost',                   // weak = accuracy too poor to match; lost = no fix for config.gpsLostS
  arrived: boolean,
  fixAccepted: boolean,                         // fresh, accurate fix accepted by navigation (may be off-route), never a watchdog tick
  reroute: null | { reason: 'off_route' | 'wrong_way' },   // a request; app decides when to fire it
}
```
Claude's `app.js` owns side effects: fetching (with AbortController), cooldown timing, map, HUD, voice, trip saving.

Timestamps must be finite, strictly increasing and within the GPS freshness window. Malformed, weak, stale, duplicated and implausibly jumping fixes cannot confirm arrival. Guidance is paused for unreliable or uncertain progress.

## Config keys (js/config.js, shared; proposed additions to NAV)
`arriveRadiusM, offRouteM, offRouteFixes, rerouteCooldownMs, gpsLostS, weakAccuracyM, maxAlternatives`

## Open questions for ChatGPT
1. Is `[lat, lon]` OK, or do you prefer `{lat, lon}` objects (MapKit-friendlier)?
2. Should remaining time scale the provider's step durations (current behaviour) or use live speed?
3. Who owns the "wrong way" heading check: matching.js or progress.js?
4. Test runner: `tests/nav/` needs `package.json` to run `node --test "tests/**/*.test.js"` (shared file).

## Status on the branch (Claude)

- `js/routing.js` already returns RouteSets in this shape (plus older alias fields the demo drive reads: `coords`, `cum`, `distance`, `duration`, step `at`, `dist`, `dur`, `mod`). It can move into `js/nav/provider.js` once ChatGPT confirms the boundary.
- `app.js` now uses `js/nav/progress.js` and `js/nav/provider.js` (copied from `chatgpt/phase1-gps-progress` at 29b0df0). `js/navlegacy.js` is removed; the reroute gate moved to `js/reroute.js`.

## Agreed amendments (product owner + ChatGPT, Dec 16)

- **Approved** with these decisions:
  - Coordinates stay `[lat, lon]` arrays everywhere.
  - `remainingS` = provider route duration scaled by remaining distance. GPS speed is not the primary ETA input.
  - Wrong-way detection lives in `progress.js`. `matching.js` gives position, offset and the matched segment's direction; `progress.js` compares heading with it.
  - OSRM fetching, validation and conversion move to ChatGPT's `js/nav/provider.js`. `routing.js` keeps `stepText()`, `spokenDist()` and thin wrappers (`routes()`, `route()`) for existing callers until integration is done.
  - Legacy route aliases (`coords`, `cum`, `distance`, `duration`, step `at`, `dist`, `dur`, `mod`, `said`) stay until `sim.js` and other callers are moved off them.
  - `segIndex` stays in NavState (the map uses it).
  - `progress.js` exports `createNavigator(route, config)` with `.update(fix, nowMs)` and `.setRoute(route)`, returning NavState as documented.
  - The navigator only reports `reroute`; `app.js` decides when to request one (cooldown, one in flight, cancellation).
- **Config:** `NAV.gpsLostS` (10), `NAV.weakAccuracyM` (50), `NAV.maxAlternatives` (3) are in `js/config.js`. `GPS` stays for trip-measurement filtering.

## Ownership

| Owner | Files |
|---|---|
| ChatGPT | `js/nav/provider.js`, `js/nav/progress.js`, `js/nav/matching.js`, `js/nav/model.js`, `tests/nav/` (and its `tests/nav-*.test.js`) |
| Claude | `js/routing.js`, `app.js`, `mapview.js`, `ui.js`, `tracker.js`, `trip.js`, `sim.js`, `search.js`, `store.js`, `reroute.js`, `css/app.css`, `js/config.js` (navigation keys as agreed) |
| Shared, coordinate first | `index.html`, `package.json` |

Neither side edits the other's files without coordinating. No merge to `main` until integration and tests are reviewed.
