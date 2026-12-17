// Live traffic during a drive (Claude, navigation engine). Pure logic: no DOM, no network.
// Uses only real provider data (Mapbox driving-traffic). Without it every function says "no traffic data".

// What traffic looks like from the car's position: the delay still ahead and the congestion runs
// in the next aheadM metres. delayS is the route's traffic delay scaled to the part not yet driven.
export function trafficAhead(route, navState, {aheadM = 3000} = {}) {
  if (!route?.trafficAware) return {available: false, delayS: null, segments: []};
  const along = Number.isFinite(navState?.alongM) ? navState.alongM : 0;
  const total = route.cumM?.[route.cumM.length - 1] || 0;
  const left = total > 0 ? Math.max(0, 1 - along / total) : 0;
  const delayS = Number.isFinite(route.trafficDelayS) ? Math.round(route.trafficDelayS * left) : null;
  const segments = (route.traffic || [])
    .filter(s => s.toM > along && s.fromM < along + aheadM)
    .map(s => ({fromM: Math.max(0, s.fromM - along), toM: Math.min(aheadM, s.toM - along), level: s.level}));
  return {available: true, delayS, segments};
}

// Share of route a's remaining geometry that route b also uses (within 25 m), sampled every 100 m.
function overlap(a, alongA, b) {
  const pts = [];
  for (let m = alongA, i = 0; i < a.geometry.length - 1 && pts.length < 200; m += 100) {
    while (i < a.cumM.length - 2 && a.cumM[i + 1] < m) i++;
    if (a.cumM[i + 1] < m) break;
    const f = (m - a.cumM[i]) / Math.max(1e-9, a.cumM[i + 1] - a.cumM[i]);
    pts.push([a.geometry[i][0] + (a.geometry[i + 1][0] - a.geometry[i][0]) * f, a.geometry[i][1] + (a.geometry[i + 1][1] - a.geometry[i][1]) * f]);
  }
  if (!pts.length) return 1;
  const near = p => b.geometry.some((q, k) => k < b.geometry.length - 1 && segDist(p, q, b.geometry[k + 1]) <= 25);
  return pts.filter(near).length / pts.length;
}
function segDist(p, a, b) {
  const k = Math.cos(p[0] * Math.PI / 180) * 111195, y = 111195;
  const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * y, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * y;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Decides when to look for a faster route and whether a fresh answer is worth offering.
// - checks at most every checkEveryMs, only on route with good GPS and a traffic-aware route
// - offers a route only if it is clearly different (< 70 % shared) and saves at least
//   max(minSavingS, minSavingFrac x current remaining time), measured against the fresh time of the
//   current way when the provider returned it, otherwise against the current estimate
// - after the driver declines, or an offer times out, nothing is offered for declineCooldownMs
export function createTrafficMonitor({checkEveryMs = 180000, minSavingS = 120, minSavingFrac = 0.1, declineCooldownMs = 600000} = {}) {
  let lastCheck = -Infinity, quietUntil = -Infinity;
  return {
    due(nowMs, navState, route) {
      return !!route?.trafficAware && navState?.gps === 'ok' && navState.routeState === 'on_route' && !navState.arrived
        && nowMs - lastCheck >= checkEveryMs && nowMs >= quietUntil && (navState.remainingM ?? 0) > 2000;
    },
    checked(nowMs) { lastCheck = nowMs; },
    evaluate(route, navState, set) {
      if (!route || !navState || !set?.trafficAware || !Array.isArray(set.routes) || !set.routes.length) return null;
      const along = navState.alongM || 0;
      const same = set.routes.find(r => overlap(route, along, r) >= 0.85);
      const currentS = same ? same.durationS : navState.remainingS;
      if (!Number.isFinite(currentS)) return null;
      const best = set.routes.filter(r => r !== same && overlap(route, along, r) < 0.7).sort((a, b) => a.durationS - b.durationS)[0];
      if (!best) return null;
      const savingS = currentS - best.durationS;
      if (savingS < Math.max(minSavingS, minSavingFrac * currentS)) return null;
      return {route: best, savingS: Math.round(savingS), currentS: Math.round(currentS), comparedWith: same ? 'fresh' : 'estimate'};
    },
    decline(nowMs) { quietUntil = nowMs + declineCooldownMs; },
    reset() { lastCheck = -Infinity; quietUntil = -Infinity; },
  };
}
