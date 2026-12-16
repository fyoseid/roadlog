# Roadlog architecture

Plain ES modules, no build step, served as-is by GitHub Pages. Leaflet renders the map, with optional MapLibre/OpenFreeMap vector tiles and raster fallback.

## Modules

| File | Job | Touches DOM? |
|---|---|---|
| `js/config.js` | Service URLs and every threshold (GPS filters, arrival radius, stats minimums) | no |
| `js/format.js` | Miles, minutes, mph, dates | no |
| `js/geo.js` | Distances, bearings, snapping to the route, thinning a breadcrumb | no |
| `js/tracker.js` | **GPS measurement**: filters fixes, distance, moving time, validated top speed | no |
| `js/trip.js` | **Trip lifecycle**: start, feed fixes, live numbers, finished trip record | no |
| `js/store.js` | **Persistence**: localStorage today, v1 to v2 migration | no |
| `js/stats.js` | **Destination intelligence** and the lifetime dashboard | no |
| `js/nav/provider.js` | (ChatGPT) OSRM request, response checks, timeouts, error codes, conversion to contract Routes | no |
| `js/nav/matching.js` | (ChatGPT) GPS position to nearest point on the route | no |
| `js/nav/progress.js` | (ChatGPT) `createNavigator`: progress, ETA, step countdown, off-route, wrong way, GPS state, arrival | no |
| `js/routing.js` | Wrappers over the provider (one retry), turn instruction wording | no |
| `js/speech.js` | Phase 2: speaks guidance cues now or drops them (no queue), cuts speech when guidance turns unreliable, resets on reroute/stop | speech only |
| `js/reroute.js` | When the app may request a reroute: cooldown, one at a time, cancel | no |
| `js/search.js` | Nearby-first search: intent (category, business, address), providers, distance ranking | no |
| `js/hours.js` | Reads OpenStreetMap opening hours (common forms only; unknown forms give no status) | no |
| `js/places.js` | Named saved and recent destinations | no |
| `js/roadinfo.js` | Bounded, cached mapped speed limits and stop/signal landmarks | no |
| `js/sheets.js` | Pointer and keyboard controls for sheet expansion/collapse | yes |
| `js/mapstyle.js` | Roadlog's map colors on top of the free OpenFreeMap Positron vector style | no |
| `js/sim.js` | Demo drive: pretend car with acceleration and braking, on its own clock | no |
| `js/voice.js` | Spoken directions | speech only |
| `js/mapview.js` | Leaflet map, markers, route line, report mini-map | yes |
| `js/ui.js` | HTML for preview, driving display, trip report, trips dashboard | yes |
| `js/app.js` | Wires it together: search, preview, driving, arrival | yes |

The modules marked "no" are the logic a native app would port. They have unit tests (`npm test`).

## Trip record (v2)

One shape everywhere: the driving display and the saved trip both read the same `trip.js` session, so they can't disagree.

| Field | Meaning |
|---|---|
| `kind` | `real` or `demo`. Demo trips are never mixed into real stats |
| `origin`, `dest` | `{lat, lon, label}` / `{name, sub, lat, lon}` |
| `departedAt`, `arrivedAt` | Wall-clock timestamps (ms) |
| `estimatedS` | Route estimate when navigation began (A) |
| `elapsedS` | Real time, departure to arrival (B). For demo: how long you watched |
| `movingS` | Time the car was moving, above ~3 mph (C) |
| `simulatedS` | Demo only: time the pretend car took (D) |
| `estimatedArrivalAt`, `etaDiffS` | Expected arrival, and actual minus estimated (+ = late) |
| `distanceM`, `plannedDistanceM` | Driven (validated) vs planned |
| `avgSpeedMs` | distance / trip time (elapsed, or simulated for demo) |
| `movingAvgMs` | distance / moving time |
| `maxSpeedMs` | Validated top speed (see below) |
| `path` | Thinned breadcrumb, at most 400 points |
| `quality` | GPS samples used and rejected, by reason |
| `departHour`, `departDow` | For time-of-day and day-of-week comparisons |

"Trip duration" for comparisons is `elapsedS` for real trips and `simulatedS` for demo trips (`store.tripDuration`).

## GPS validation (tracker.js)

- Fixes with accuracy worse than 30 m never count toward distance or speed.
- Fixes less than 0.5 s apart are duplicates.
- A jump faster than 150 mph (after allowing for GPS error) is a glitch: no distance. Three in a row re-anchors.
- A speed only counts toward the record if the phone's reading agrees with the speed implied by position changes, the change from the last good reading is under 8 m/s², and it holds for 3 readings in a row (the record is the lowest of those 3).
- Parked GPS wobble adds no distance; gaps over 30 s only count as moving if the car covered the ground.

## Destination intelligence (stats.js)

`destinationStats` groups trips within 200 m of the destination. `timePattern` compares by part of day (night, morning, midday, evening) and weekday vs weekend, and returns nothing until there are 3 matching trips. No predictions are made from thinner data.

## Moving to native and the cloud

- **Swift/SwiftUI**: `TripRecord` struct with the fields above. `tracker.js` maps to a `CLLocationManager` delegate (`horizontalAccuracy`, `speed`, `speedAccuracy`, `timestamp`); keep the thresholds in one config. Background tracking needs the "location" background mode and Always permission.
- **Supabase/Postgres**: one `trips` table with the fields above (`path` as `jsonb` or PostGIS `geography(LineString)`), `user_id uuid references auth.users`, row-level security `user_id = auth.uid()`. `store.js` is the only file that changes: swap localStorage for a local queue that syncs.
- **Android**: same record and thresholds, `FusedLocationProviderClient`.

## Search (search.js)

1. **Intent.** Typed words are matched against a list of categories ("gas", "coffee shops", "parking"...). A match is a category search. Text starting with a number, containing a ZIP or a comma is an address search. Anything else is a business/name search.
2. **Category search**: Overpass (OpenStreetMap places with that tag) around the search center, starting at 3 km and widening (8, 20, 50 km) until there are at least 6 places. If Overpass is down, OpenStreetMap's Nominatim search is used for the same category inside the same box (paced to 1 request per second).
3. **Business/name search**: Photon (biased to the center, plus a 40 km box) and Overpass name/brand matches around the center (10, 30, 80 km), merged and de-duplicated.
4. **Ranking**: every result's distance is computed from the search center. An exact city/ZIP match goes first, then matching businesses nearest first, then matching streets/addresses nearest first, then the rest.
5. **Search center**: GPS position; if location is off, a point the user long-presses on the map, else the map center (the UI says which). "Search this area" re-runs the search where the map was moved.
6. Type-ahead is debounced (350 ms for Photon, a further 500 ms before Overpass), and every new keystroke cancels the previous requests.
7. Hours come from OpenStreetMap `opening_hours` and are shown only when parsed confidently. Ratings are not shown: no free, reliable source exists.

## Map services: what's in use and production options

The app uses free public services with no keys. They are fine for a personal prototype but **not for a commercial app**:

| Service | Used for | Limit |
|---|---|---|
| OSRM demo server (router.project-osrm.org) | Routes | Volunteer-run, no SLA, light use only; car profile only; no live traffic |
| Photon (photon.komoot.io) | Search | Public instance, fair use only |
| Nominatim | Backup search | About 1 request per second, no type-ahead |
| OpenFreeMap (tiles.openfreemap.org) | Vector map (MapLibre GL via the Leaflet plugin) | Free, no key, no SLA; operator may change or stop it |
| Overpass (overpass-api.de, overpass.private.coffee) | Nearby businesses and categories | Public servers; overpass-api.de discourages app use; private.coffee asks for notice before large projects |
| tile.openstreetmap.org | Fallback map tiles when WebGL is unavailable | OSM tile policy forbids heavy or commercial app use |

Recommendation for production:
1. **Native iOS app**: use Apple MapKit (`MKDirections`): routes, ETA with traffic, and steps, at no per-request cost to iOS apps. Add Mapbox Navigation SDK only if you need richer turn-by-turn than MapKit gives.
2. **Web/Android, OSM-based and cheap**: a hosted Valhalla/OSRM provider such as Stadia Maps (paid plans allow commercial use; the free plan does not) or GraphHopper, with their vector tiles.
3. **Full control**: self-host OSRM or Valhalla plus Protomaps tiles on your own server.

Keep the current services until a replacement is configured and tested. Swapping is a change to `config.js` and the response parsing in `routing.js`.

## Phase 1 navigation (in progress, branch `phase1-nav-wiring`)

Ownership: ChatGPT owns `js/nav/*` and `tests/nav/` (architecture, route contract, progress, matching). Claude owns the wiring (`app.js`), map (`mapview.js`), driving UI (`ui.js`, `app.css`) and `routing.js`. The proposed data contract is in [NAV-CONTRACT.md](NAV-CONTRACT.md) and is waiting for ChatGPT's confirmation.

Flow while driving:

```
GPS fix ─► trip.js session (trip records, unchanged)
       └─► navigator.update(fix, now) ─► NavState ─► app.js: HUD, map, voice, arrival
watchdog (1 s) ─► navigator.update(null, now) ─► gps: ok / weak / lost
NavState.reroute ─► reroute gate (cooldown, one at a time, GPS ok, not demo) ─► routing.routes() ─► navigator.setRoute()
```

- **Route choice.** `routing.routes()` asks OSRM for up to 3 alternatives. The public demo sometimes returns 2 or 3, often 1. The preview shows a card per route and the map draws the others in grey (tap to pick). Every route is labelled "Estimate without live traffic" because OSRM has no traffic data.
- **Navigator.** `app.js` uses ChatGPT's `createNavigator(route, NAV)` from `js/nav/progress.js`. ETA is the provider's duration scaled by distance left. Known issues found in integration are listed as `todo` tests in `tests/integration.test.js`.
- **Noise.** Fixes with accuracy worse than 50 m are "weak": they move the car but never count toward off-route, and voice prompts pause. Off-route needs 3 accurate fixes beyond 55 m in a row. Driving against the route direction (2 fixes) also asks for a reroute; the app passes the phone's heading.
- **GPS loss.** No fix for 10 s shows "GPS signal lost", blanks the speed, says it once per outage, and keeps the last progress. The next fix clears it.
- **Rerouting.** At most one request in flight, 12 s cooldown, cancelled when the drive ends, never on demo drives or weak GPS. Failures show a message and it tries again after the cooldown.
- **Arrival.** The navigator says "arrived" within 35 m of the route end. The app ends the trip only when that is confirmed on two fixes in a row with the raw position within 75 m of the route end (or 35 m of the destination pin), so one GPS jump can't end a trip.
- **No GPS at start.** A real drive can start without a fix: it shows "Waiting for GPS signal…", blanks the speed and centers on the route start. A remembered position older than 15 s is not used.
- **Not changed:** trip measurement (`tracker.js`, `trip.js`), storage, stats, search, and the demo drive (`sim.js` still reads the older step field names, which `routing.js` keeps as aliases).

## Phase 2 turn-by-turn (branch `phase2-turn-by-turn`)

ChatGPT owns `js/nav/guidance.js` (when a cue is due) and `js/nav/instruction.js` (HUD model). Claude owns wiring, wording, speech and the HUD. See [PHASE2-GUIDANCE.md](PHASE2-GUIDANCE.md).

```
fix ─► navigator.update ─► NavState ─► speech.js: guidance.update(navState, {speedMps}) ─► cue? ─► cueText() ─► voice.say (now or never)
                                                └► buildInstructionModel ─► ui.hud (banner, "then" line, ETA)
watchdog tick (no fix) ─► navigator.update(null) ─► speech.js with fresh:false (HUD only, no cue scheduling)
```

- **Wording** stays in `routing.js`: `stepText()`, `spokenDist()`, and `cueText()` for cue stages (advance/prepare: "In 900 feet, turn right…", now: the instruction, arrive: "<destination> is on the right").
- **No stale speech.** Speech is never queued: each cue replaces whatever is playing. Speech is cut when guidance becomes unreliable (weak/lost GPS, checking or off route), on reroute, and when the drive ends.
- **HUD.** The banner shows the countdown and the following maneuver only when guidance is reliable. Otherwise it turns grey and says "GPS lost", "Weak GPS", "Checking…" or "Off route".
- **Start prompt.** "Head west on…" is spoken as a protected utterance (`voice.js`): a turn cue due in the first seconds waits and plays right after it. Only the newest waiting cue is kept, and it is dropped if older than 4 s.
- **Cue distances** use the fix's own GPS speed, falling back to the trip's filtered speed.
- **Arrival, both layers.** The navigator reports `arrived` only on a fresh good fix within 35 m (remaining distance and straight-line to the route end). The app ends the trip after two such fixes in a row that are also within 75 m of the route end or 35 m of the pin. In practice that is "navigator says arrived twice in a row".
- **Unchanged from Phase 1:** arrival confirmation (the guidance "arrive" cue never ends a trip), reroute gate, GPS watchdog.
