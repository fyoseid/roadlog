# Multi-stop routes: engine foundation for Phase 3B (Claude)

## What the public OSRM demo server supports (checked live, Dec 17)

| Feature | Supported? | Notes |
|---|---|---|
| Stops (waypoints) | Yes | One leg per stop. |
| Alternatives on a multi-stop route | No | Only 1 route comes back, so the engine doesn't ask. |
| `exclude=motorway` (avoid highways) | No | HTTP 400 "Exclude flag combination is not supported". |
| `exclude=toll` (avoid tolls) | No | Same 400 error. |
| `exclude=ferry` | No | Same 400 error. |

So the "avoid highways/tolls" items in ROADMAP 3B need a routing provider decision first, and that decision is the user's. Until then, the UI must not offer those options. Typical candidates are self-hosted OSRM with exclude classes, or Valhalla, or GraphHopper, which support them.

## Engine API

- `provider.route({origin, destination, stops: [[lat, lon], ...], heading})`: up to `MAX_STOPS` (8).
  - Each stop becomes one step `{type: 'waypoint', stopIndex}`. The provider's extra depart at each stop is dropped.
  - `route.legs = [{index, endAtM, distanceM, durationS, stop, final}]`.
  - `route.stops` and `set.stops` hold the stops.
- **NavState** gains:
  - `stopsPassed`: the number of stops reached, counting a stop once progress is within 15 m of it or past it.
  - `nextStop: {index, toM, location} | null`.
  - Arrival still happens only at the final destination.
- `remainingStops(route, navState)` (`js/reroute.js`): the stops not yet reached, in order.
- `routing.routes(from, to, {stops})` and `routing.rerouteRoutes(from, to, {stops})` pass stops through.
- Wording: `stepText` returns "Arrive at stop 1, on the right". Guidance treats a stop like a maneuver, with advance, prepare and now cues.

## Wiring needed in `app.js` (ChatGPT's file) before stops are offered in the UI

```js
// reroute(): never drop a stop
const set = await routing.rerouteRoutes(p, [dest.lat, dest.lon], {signal: ctl.signal, heading, stops: remainingStops(d.route, d.latestState)});
```

Until stops can be added in the UI, nothing changes for single-destination drives. All 176 existing tests still pass.
