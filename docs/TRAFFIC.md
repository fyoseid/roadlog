# Live traffic: engine side (Claude)

The owner approved Mapbox on Dec 17 (free tier 100,000 Directions requests/month, then $2.00 per 1,000). Traffic is used only when the owner sets a token, and the app never claims traffic without real Mapbox data.

## Setup (owner)

1. Create a Mapbox account and a **public** token (`pk.…`).
   - Under URL restrictions, add `https://fyoseid.github.io/roadlog/`, so the token only works on Roadlog's site.
2. Put the token in `js/config.js` → `SERVICES.mapbox.token`. A URL-restricted public token is designed to sit in web page code. Never use a secret (`sk.…`) token.

## Engine API

- `provider.route(...)`: with a token, uses `mapbox/driving-traffic` with congestion annotations.
  - Mapbox returns at most 1 alternative.
  - If Mapbox fails (bad token, rate limit, outage, bad data), it falls back to OSRM and sets `set.trafficError`. Navigation never depends on the traffic service.
  - A cancel or "no route" is not retried.
- Route fields:
  - `trafficAware`.
  - `durationTypicalS`: the time without traffic.
  - `trafficDelayS`: how much traffic adds.
  - `traffic: [{fromM, toM, level}]`, where `level` is `low|moderate|heavy|severe|unknown`. It is left empty if the data can't be lined up with the route.
- `trafficAhead(route, navState, {aheadM})` (`js/nav/traffic.js`) returns `{available, delayS, segments}`.
  - `delayS` is the delay still ahead.
  - `segments` are the congestion runs in the next `aheadM` metres, measured from the car.
- `createTrafficMonitor()`: when to look for a faster route, and whether to offer it.
  - `due(nowMs, navState, route)`: at most every 3 min. Only on route, with good GPS, more than 2 km left, and a traffic-aware route.
  - `checked(nowMs)`: record that a check was made.
  - `evaluate(route, navState, set)`: returns `{route, savingS, currentS, comparedWith}` or `null`.
    - The offered route must share less than 70 % of the remaining way.
    - It must save at least max(2 min, 10 %) against the fresh time of the current way, when the provider returned it.
  - `decline(nowMs)`: nothing more is offered for 10 min.

## Wiring needed (ChatGPT: app.js, map, UI)

- **ETA panel:** show "+N min traffic" from `trafficAhead(...).delayS`, and label it "Live traffic (Mapbox)".
- **Map:** colour the route by `route.traffic` levels, with `unknown` drawn neutral.
- **Faster-route checks:**
  - When `monitor.due(...)` is true, call `checked`, then request routes from the car's position. Pass `heading` and `stops: remainingStops(...)`.
  - Pass the answer through `evaluate`. If it returns an offer, show "Faster route: saves N min. [Switch] [Keep]". Switching works like a reroute; Keep calls `decline`.
  - Never switch automatically.
- **Route preview:** show `trafficDelayS` and `durationTypicalS`.

Request budget: one drive is about 1 route request plus 1 every 3 minutes while on route.

## Keeping traffic fresh (added)

Each periodic check (every 3 min) already asks Mapbox for routes from the car. Before deciding on an offer, the UI should call
`refreshTraffic(d.route, d.latestState, set)` from `js/nav/traffic.js` and then `updateTraffic(d)`. If the fresh answer still
follows the current way (85 % or more shared), it stores the new delay and congestion as `route.liveTraffic`; `trafficAhead()`
then uses it automatically. The route the driver follows (geometry, steps) never changes, and no extra requests are made.

## Mapbox timeout

`SERVICES.mapbox.timeoutMs` (6 s) is shorter than the free router's 10 s, so if Mapbox is slow or down the app falls back to OSRM sooner.

## Alternatives with stops

With stops, `alternatives` stays off. Whole-trip alternatives would also have to keep every stop; a later option is to look for
alternatives only on the current leg (car to next stop) and join the rest unchanged.
