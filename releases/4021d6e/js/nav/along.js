// Search along the route (Claude, engine, build-order step 6).
// Finds places close to the road still ahead, orders them by how far ahead they are, and works out
// what each one costs: the minutes and miles a stop there adds, from a real route request with the
// stop put in at the right place among the stops still to visit, and the new arrival time.
// Pure apart from addedTimes(), which takes the routing function as an argument (easy to test and
// the same shape on iPhone). Coordinates are [lat, lon]; distances metres; times seconds / ms.

export const ALONG = Object.freeze({
  aheadM: 40000,      // only look this far up the road
  bufferM: 800,       // a place counts as "on the way" within this distance of the road
  sampleM: 500,       // corridor points for the places query, one every this many metres
  maxPoints: 80,      // never send more corridor points than this
  maxResults: 20,     // places kept after filtering
  maxDetours: 5,      // places that get a real route request for the added time
});

const LAT_M = 111195;
const BEHIND_LOOK_M = 1000;   // how far back to look when deciding a place was already passed
const finite = Number.isFinite;
const geometryOf = route => route?.geometry || route?.coords;
const cumOf = route => route?.cumM || route?.cum;

// The point at a distance along the route.
export function pointAlong(route, d) {
  const g = geometryOf(route), c = cumOf(route);
  if (!g?.length) return null;
  if (!(d > 0)) return g[0].slice();
  if (d >= c[c.length - 1]) return g[g.length - 1].slice();
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= d) lo = mid; else hi = mid; }
  const f = c[hi] > c[lo] ? (d - c[lo]) / (c[hi] - c[lo]) : 0;
  return [g[lo][0] + (g[hi][0] - g[lo][0]) * f, g[lo][1] + (g[hi][1] - g[lo][1]) * f];
}

// Points along the road ahead, from fromM up to aheadM further (or the route end), every sampleM,
// thinned so there are at most maxPoints. These describe the search corridor.
export function corridor(route, fromM, {aheadM = ALONG.aheadM, sampleM = ALONG.sampleM, maxPoints = ALONG.maxPoints} = {}) {
  const c = cumOf(route);
  if (!c?.length) return [];
  const start = Math.max(0, Math.min(fromM || 0, c[c.length - 1]));
  const end = Math.min(c[c.length - 1], start + aheadM);
  const step = Math.max(sampleM, (end - start) / Math.max(1, maxPoints - 1));
  const pts = [];
  for (let d = start; d < end; d += step) pts.push(pointAlong(route, d));
  pts.push(pointAlong(route, end));
  return pts;
}

// An Overpass query for one search category (js/search.js CATEGORIES entry) around the corridor line.
export function corridorQuery(cat, pts, bufferM = ALONG.bufferM) {
  const line = pts.map(p => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(',');
  const tag = ([k, v]) => v.includes('|') ? `["${k}"~"^(${v})$"]` : `["${k}"="${v}"]`;
  return `[out:json][timeout:20];(${cat.tags.map(t => `nwr${tag(t)}(around:${Math.round(bufferM)},${line});`).join('')});out center tags 200;`;
}

// Where a point sits against the road from fromM onward (never behind the car).
// {alongM, offRouteM, behind} or null when the route has no road ahead. behind: the place is nearest to
// the car's own position from behind (already passed), so it is not "ahead".
export function placeOnRoute(route, p, fromM = 0, aheadM = Infinity) {
  const g = geometryOf(route), c = cumOf(route);
  if (!g || g.length < 2 || !finite(p?.[0]) || !finite(p?.[1])) return null;
  const lonM = LAT_M * Math.cos(p[0] * Math.PI / 180);
  let best = null, nearest = null;   // best: on the road ahead; nearest: anywhere from 1 km back
  for (let i = 0; i < g.length - 1; i++) {
    if (c[i + 1] < fromM - BEHIND_LOOK_M) continue;
    if (c[i] > fromM + aheadM) break;
    const ax = (g[i][1] - p[1]) * lonM, ay = (g[i][0] - p[0]) * LAT_M;
    const bx = (g[i + 1][1] - p[1]) * lonM, by = (g[i + 1][0] - p[0]) * LAT_M;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const len = c[i + 1] - c[i];
    const at = f => { const x = ax + f * dx, y = ay + f * dy; return {alongM: c[i] + f * len, offRouteM: Math.sqrt(x * x + y * y)}; };
    const free = at(len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0);
    if (!nearest || free.offRouteM < nearest.offRouteM) nearest = free;
    if (c[i + 1] < fromM) continue;
    const ahead = free.alongM >= fromM ? free : at(len > 0 ? (fromM - c[i]) / len : 1);
    if (!best || ahead.offRouteM < best.offRouteM) best = ahead;
  }
  if (!best) return null;
  // nearest to the road the car has already driven (more than 25 m back, so not just beside the car)
  return {...best, behind: nearest.alongM < fromM - 25 && nearest.offRouteM < best.offRouteM - 1};
}

// Places close to the road ahead, nearest-ahead first. Each gets alongM (position on the route),
// aheadM (road distance from the car) and offRouteM (straight-line distance from the road).
// Duplicates (same name within 150 m of road position) are dropped.
export function placesAlong(route, places, fromM = 0, {bufferM = ALONG.bufferM, aheadM = ALONG.aheadM, maxResults = ALONG.maxResults} = {}) {
  const out = [];
  for (const pl of places || []) {
    const on = placeOnRoute(route, [pl.lat, pl.lon], fromM, aheadM);
    if (!on || on.behind || on.offRouteM > bufferM) continue;
    const aheadBy = on.alongM - fromM;
    if (aheadBy > aheadM) continue;
    const name = String(pl.name || '').toLowerCase();
    if (out.some(o => String(o.name || '').toLowerCase() === name && Math.abs(o.alongM - on.alongM) < 150)) continue;
    out.push({...pl, alongM: on.alongM, aheadM: aheadBy, offRouteM: on.offRouteM});
  }
  out.sort((a, b) => a.aheadM - b.aheadM || a.offRouteM - b.offRouteM);
  return out.slice(0, maxResults);
}

// The stops still to visit when the car is fromM along the route: the stops whose leg ends ahead.
export function remainingStopsAt(route, fromM) {
  const all = Array.isArray(route?.stops) ? route.stops : [];
  const legs = (route?.legs || []).filter(l => !l.final);
  return all.map((s, i) => ({s, at: legs.find(l => l.index === i)?.endAtM}))
    .filter(x => !finite(x.at) || x.at > fromM).map(x => ({stop: x.s.slice(), atM: finite(x.at) ? x.at : null}));
}

// The stops still to visit, with the new place put in order: before the first remaining stop that
// lies further along the road than the place. A round trip's turnaround is a stop like any other.
// Returns {stops, insertAt}.
export function stopsWithPlace(route, fromM, place) {
  const remaining = remainingStopsAt(route, fromM);
  let insertAt = remaining.findIndex(x => x.atM !== null && x.atM > place.alongM);
  if (insertAt < 0) insertAt = remaining.length;
  const stops = remaining.map(x => x.stop);
  stops.splice(insertAt, 0, [place.lat, place.lon]);
  return {stops, insertAt};
}

// What a stop costs, from two real routes from the same spot: without it (base) and with it.
export function detourCost(base, withStop, now) {
  const addedS = Math.max(0, Math.round(withStop.durationS - base.durationS));
  const addedM = Math.max(0, Math.round(withStop.distanceM - base.distanceM));
  return {addedS, addedM, driveS: Math.round(withStop.durationS), etaMs: now + Math.round(withStop.durationS) * 1000,
    baseEtaMs: now + Math.round(base.durationS) * 1000, trafficAware: !!withStop.trafficAware};
}

// Real added time for the first maxDetours places. routeFn({origin, destination, stops, heading,
// avoid, signal}) resolves to a RouteSet (js/nav/provider.js route). Requests run one after another
// so a free server isn't flooded. A place whose request fails keeps {error: code} and is listed last.
// Returns {base, results} where each result is the place plus detourCost fields and {stops, insertAt}.
export async function addedTimes({route, fromM, origin, destination, heading, avoid = [], now = Date.now(), signal},
  places, routeFn, {maxDetours = ALONG.maxDetours} = {}) {
  const remaining = remainingStopsAt(route, fromM).map(x => x.stop);
  const base = (await routeFn({origin, destination, stops: remaining, heading, avoid, signal, alternatives: false})).routes[0];
  const results = [];
  for (const pl of places.slice(0, maxDetours)) {
    if (signal?.aborted) break;
    const plan = stopsWithPlace(route, fromM, pl);
    try {
      const r = (await routeFn({origin, destination, stops: plan.stops, heading, avoid, signal, alternatives: false})).routes[0];
      results.push({...pl, ...plan, ...detourCost(base, r, now)});
    } catch (e) {
      if (signal?.aborted || e.code === 'aborted') throw e;
      results.push({...pl, ...plan, error: e.code || 'error'});
    }
  }
  results.sort((a, b) => (a.error ? 1 : 0) - (b.error ? 1 : 0) || (a.addedS ?? 0) - (b.addedS ?? 0) || a.aheadM - b.aheadM);
  return {base: {durationS: base.durationS, distanceM: base.distanceM, etaMs: now + Math.round(base.durationS) * 1000}, results};
}
