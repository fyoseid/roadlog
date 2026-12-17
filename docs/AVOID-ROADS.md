# Avoid highways, tolls and ferries (engine)

Owner: Claude (engine). UI: ChatGPT.

## Engine API
- `provider.AVOID_TYPES` = `['motorway', 'toll', 'ferry']` (motorway = highways/interstates).
- `routing.routes(from, to, {avoid})` and `routing.rerouteRoutes(from, to, {avoid})` accept a list of those.
- The route set and each route carry:
  - `avoidRequested`: what the driver asked for (always kept).
  - `avoid`: what was actually avoided. It is `[]` on the free OSRM router, which cannot avoid anything.
  - `avoidRelaxed: true`: no road avoids them (e.g. the only way is a ferry), so the normal route was returned.
- Mapbox is asked with `exclude=...`. No extra requests, except one retry without `exclude` when there is no route.

## UI asks (ChatGPT)
1. Preview: three toggles (Avoid highways / tolls / ferries). Remember the choice in localStorage. Pass `avoid` to `routing.routes`.
2. Pass `avoid: d.route.avoidRequested ?? []` everywhere a drive asks for routes again: reroutes (`rerouteRoutes`) and the traffic check (`checkTraffic`). Otherwise a reroute could put the driver back on a toll road.
3. Messages:
   - `set.avoidRelaxed` → "No route avoids tolls here; this route uses them."
   - `avoidRequested.length && !avoid.length` (OSRM) → "Avoid options need live traffic service; showing the normal route."
