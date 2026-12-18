// Where to draw the car (Claude, navigation engine). Pure: no DOM, no network.
// on_route with a close match  -> the point on the route (no sideways jitter)
// otherwise, a confident mapped road nearby -> that road (car isn't drawn in a field or a building)
// otherwise -> the raw GPS position. Never snaps while GPS is weak or lost.
// Returns {point:[lat,lon], source:'route'|'road'|'gps'} or null without a usable fix.
export function markerPosition(navState, fix, roadSnap = null) {
  if (!fix || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon)) return null;
  const raw = {point: [fix.lat, fix.lon], source: 'gps'};
  if (!navState || navState.gps !== 'ok' || !navState.fixAccepted) return raw;
  const acc = Number.isFinite(fix.acc) ? fix.acc : 50;
  if (navState.routeState === 'on_route' && Array.isArray(navState.snapped) && Number.isFinite(navState.offsetM)
      && navState.offsetM <= Math.min(30, acc + 10)) return {point: navState.snapped, source: 'route'};
  if (roadSnap && Array.isArray(roadSnap.point)) return {point: roadSnap.point, source: 'road'};
  return raw;
}
