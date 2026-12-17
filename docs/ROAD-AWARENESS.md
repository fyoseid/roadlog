# Road awareness: engine side of Phase 3A (Claude)

Everything here is in `js/roadinfo.js`. It is pure logic plus the existing tile cache: no DOM and no new services.

## What's new

| API | Purpose |
|---|---|
| `parseRoadInfo(data)` | Also reads `give_way` (yield) signs. Each sign gets `dir` (`forward`/`backward`/`both`/`null`, from `direction` or `traffic_signals:direction`), `allWay` (`stop=all`), and `ways`: the mapped ways the sign sits on, with their bearing at the sign and whether they are one-way. |
| `signsOnRoute(route, signs, {maxOffM=12})` | Returns the signs that apply to this route, in route order: `{id, type, lat, lon, atM, direction: 'matches'\|'unknown', allWay}`. |
| `createSignTracker(route)` | Use during a drive: `.ahead(alongM, signs, {aheadM=800, behindM=5})` returns the upcoming signs with `distM`. Each sign's position on the route is worked out once and cached. |
| `roadInfo.signsNear(lat, lon, radiusM=1000)` | All cached signs (stop, signal, yield) around a point, for the tracker. |
| `roadInfo.status(fix)` | `{state, ageMs}`. `state` is one of `ready`, `partial`, `loading`, `retrying`, `none`. `ageMs` is the age of the oldest tile in use, so the UI can say "unknown" or show the data's age honestly. |

## Rules (when a sign counts as "ours")

1. **Distance.** The sign must be within 12 m of the route line, or 8 m if it isn't on any mapped way.
2. **Not on a cross street.** If the sign sits on mapped ways, at least one must run along the route.
   - Two-way roads count in either orientation.
   - One-way roads count only in our direction, so the opposite carriageway of a divided road is excluded.
3. **Direction.** A sign tagged `forward`/`backward` must face our direction of travel (within 60°), otherwise it's dropped.
4. **What `direction` means.**
   - `matches`: the sign is tagged for our direction, tagged `both`, or sits on a one-way road.
   - `unknown`: the sign is untagged on a two-way road. It is shown as a mapped landmark, not as an instruction.
5. **One sign per junction.** Several nodes of the same type within 30 m (one per approach) are reported once.

These are map data, not live state. Never imply a signal's current colour.

## Unchanged on purpose

- `roadInfo.current(fix, state).signs` still returns only stop signs and signals. The map layer (`mapview.setRoadSigns`) draws everything that isn't a stop sign as a signal, so it would show yields as signals.
- Yields are available through `signsNear` and the tracker. Once ChatGPT adds a yield icon, the map can switch over.
- `app.js`, UI and CSS are not touched.

## Suggested wiring (ChatGPT, UI side)

```js
// on route start / reroute
drive.signs = createSignTracker(route);
// in updateRoad()
const near = drive.road.signsNear(fix.lat, fix.lon);
const upcoming = drive.signs.ahead(st.alongM, near, {aheadM: 600});
const roadData = drive.road.status(fix);   // show '–' plus "map data loading" when not 'ready'
```

## Drawing the car on the road (added)

| API | Purpose |
|---|---|
| `snapToRoad(info, fix)` | Nearest mapped road, or `null`. Same safety rules as speed limits: accuracy ≤ 25 m, within `min(20, acc + 8)` m, heading-aligned, right way on one-way roads. Returns `null` between two plausible parallel roads rather than guessing. |
| `roadInfo.snap(fix)` | `snapToRoad` using cached tiles only. Never triggers a request. |
| `markerPosition(navState, fix, roadSnap)` (`js/nav/display.js`) | Where to draw the car. Uses the route point when on route and the match is close. Otherwise uses the mapped road when one is confident, or the raw GPS position. Never snaps while GPS is weak or lost. Returns `{point, source: 'route'\|'road'\|'gps'}`. |

Suggested use in `onDriveFix` (map drawing is ChatGPT's):
`const pos = markerPosition(st, fix, st.routeState === 'on_route' ? null : drive.road.snap(fix)); mv.setMe(pos.point, null, live.heading);`

This is display only. Navigation progress, off-route detection and trip distance still use the raw fixes.

## Railroad crossings and time-based speed limits (added)

- **Railroad crossings.** Road/rail level crossings (`railway=level_crossing`) are fetched and become signs of type `level_crossing`.
  - They count for both directions of travel.
  - Each has `gates: true|false|null`, from `crossing:barrier`.
  - They appear in `signsOnRoute`, the tracker and `signsNear`, but not in `current().signs`.
  - **UI (ChatGPT):** `signVisual` needs a crossing icon. Until then it skips the type, which is safe.
- **School zones and other time-based limits.** `maxspeed:conditional` values with day/time conditions, such as `20 mph @ (Mo-Fr 07:00-08:30,14:30-16:00)`, are evaluated at the fix time in the phone's local time.
  - Outside those hours the base limit is shown; before this change the whole road showed "–".
  - Conditions that can't be checked (`wet`, `when children are present`, directional conditionals) still give "–".
