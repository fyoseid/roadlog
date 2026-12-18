// Smooth car movement between GPS fixes (Claude, navigation engine, roadmap step 5). Pure logic: no DOM.
// Phones send about one fix a second; drawing the car only on fixes makes it hop. Between fixes the car
// is moved along the route at its last speed, for at most 1 second past the fix (never further than it
// could really have gone), and never drawn backwards unless the car really went back (> 30 m).
// Off the route (or without a route position) the raw fix is shown unchanged.
// The iPhone app uses the Swift port (Nav/Glide.swift); the recorded drives check both agree.
const finite = Number.isFinite;
export const GLIDE = Object.freeze({maxAheadS: 1, backtrackM: 30, maxSpeedMs: 67});

function pointAt(geometry, cumM, d) {
  let lo = 0, hi = cumM.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cumM[mid] < d) lo = mid; else hi = mid; }
  const a = cumM[lo], b = cumM[hi], t = b > a ? Math.min(1, Math.max(0, (d - a) / (b - a))) : 0;
  return [geometry[lo][0] + (geometry[hi][0] - geometry[lo][0]) * t, geometry[lo][1] + (geometry[hi][1] - geometry[lo][1]) * t];
}

export function createGlide(c = GLIDE) {
  let route = null, last = null, shownAlong = null;
  return {
    setRoute(r) { route = r && Array.isArray(r.geometry) && Array.isArray(r.cumM) && r.geometry.length > 1 ? r : null; last = null; shownAlong = null; },
    // fix: {lat, lon, speedMps, t, alongM (route position or null when off route)}
    fix(f) {
      if (!f || !finite(f.t) || !finite(f.lat) || !finite(f.lon)) return;
      const onRoute = route && finite(f.alongM);
      if (onRoute && shownAlong != null && f.alongM < shownAlong - c.backtrackM) shownAlong = null;   // really went back
      last = {lat: f.lat, lon: f.lon, t: f.t, alongM: onRoute ? f.alongM : null,
        speed: finite(f.speedMps) && f.speedMps > 0 ? Math.min(f.speedMps, c.maxSpeedMs) : 0};
      if (!onRoute) shownAlong = null;
    },
    // Where to draw the car at time t (ms): {lat, lon, alongM} or null before the first fix.
    at(t) {
      if (!last) return null;
      if (last.alongM == null || !route) return {lat: last.lat, lon: last.lon, alongM: null};
      const s = finite(t) ? Math.min(Math.max(0, (t - last.t) / 1000), c.maxAheadS) : 0;
      const end = route.cumM[route.cumM.length - 1];
      let along = Math.min(end, last.alongM + last.speed * s);
      if (shownAlong != null && along < shownAlong) along = shownAlong;   // never backwards
      shownAlong = along;
      const p = pointAt(route.geometry, route.cumM, along);
      return {lat: p[0], lon: p[1], alongM: Math.round(along * 1000) / 1000};
    },
  };
}
