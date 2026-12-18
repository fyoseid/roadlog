// Track timing (Claude). Timed runs that only start and only count on a race track or drag strip
// mapped in OpenStreetMap. Never on public roads: leaving the track ends the run with no time.
// Pure logic: no DOM, no network. The screen lives in app.js; tracks come from Overpass via search.js.

export const RUN_DISTANCES = Object.freeze([
  {id: 'quarter', label: '1/4 mile', m: 402.336},
  {id: 'half', label: '1/2 mile', m: 804.672},
  {id: 'mile', label: '1 mile', m: 1609.344},
  {id: 'five', label: '5 miles', m: 8046.72},
]);
// Drag-racing split markers, metres from the start.
export const SPLITS = Object.freeze([
  {id: '60ft', label: '60 ft', m: 18.288},
  {id: '330ft', label: '330 ft', m: 100.584},
  {id: 'eighth', label: '1/8 mile', m: 201.168},
  {id: '1000ft', label: '1,000 ft', m: 304.8},
]);
export const TRACK = Object.freeze({
  bufferM: 40,        // how far from a mapped raceway line still counts as on the track
  maxAccM: 20,        // weaker GPS than this ends the run
  stillMs: 1,         // at or below this (m/s) the car counts as stopped at the line
  goMs: 1.5,          // the run starts when speed first passes this
  maxGapS: 3,         // a longer gap between GPS fixes ends the run
  searchRadiusM: 40000,
});

const R = 6371008.8, rad = d => d * Math.PI / 180;
export function distM(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Distance from p to segment a-b, on a local flat projection (fine at track scale).
function segDist(p, a, b) {
  const k = Math.cos(rad(p[0])) * 111320, m = 110540;
  const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * m, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * m;
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < (xj - xi) * (p[0] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// Overpass query: mapped raceways and motorsport tracks around a point.
export function trackQuery([lat, lon], r = TRACK.searchRadiusM) {
  const a = `(around:${Math.round(r)},${lat},${lon})`;
  return `[out:json][timeout:25];(way["highway"="raceway"]${a};way["leisure"="track"]["sport"~"motor|drag|karting|motocross|racing"]${a};` +
    `way["sport"="motor"]["leisure"~"sports_centre|stadium"]${a};);out geom tags;`;
}
// Overpass JSON -> [{id, name, kind, line, area}]
export function tracksFromOsm(json) {
  const out = [];
  for (const el of json?.elements || []) {
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const pts = el.geometry.filter(g => Number.isFinite(g?.lat) && Number.isFinite(g?.lon)).map(g => [g.lat, g.lon]);
    if (pts.length < 2) continue;
    const t = el.tags || {};
    const closed = pts.length > 3 && distM(pts[0], pts[pts.length - 1]) < 1;
    const drag = /drag/i.test(`${t.sport || ''} ${t.name || ''} ${t.raceway || ''}`);
    out.push({id: `way/${el.id}`, name: t.name || (drag ? 'Drag strip' : 'Race track'), kind: drag ? 'drag' : 'track',
      line: pts, area: closed && t.highway !== 'raceway' ? pts : null});
  }
  return out;
}
// The track the point is on, or null.
export function trackAt(p, tracks, bufferM = TRACK.bufferM) {
  if (!Array.isArray(p) || !p.every(Number.isFinite)) return null;
  let best = null, bestD = Infinity;
  for (const t of tracks || []) {
    if (t.area && inside(p, t.area)) return t;
    for (let i = 1; i < t.line.length; i++) {
      const d = segDist(p, t.line[i - 1], t.line[i]);
      if (d < bestD) { bestD = d; best = t; }
    }
  }
  return bestD <= bufferM ? best : null;
}
export function nearestTrack(p, tracks) {
  let best = null, bestD = Infinity;
  for (const t of tracks || []) for (const q of t.line) { const d = distM(p, q); if (d < bestD) { bestD = d; best = t; } }
  return best ? {track: best, distanceM: bestD} : null;
}

// One timed run. Feed GPS fixes {lat, lon, acc, speed, t(ms)}; read .state.
// armed -> (stopped at the line, then moves off) running -> finished | aborted
export function createRunTimer({distanceM, tracks, c = TRACK}) {
  let state = {phase: 'armed', note: 'Stop at the start line, then go.', elapsedS: 0, coveredM: 0, splits: [], speedMs: 0};
  let last = null, t0 = null, track = null, stopped = false, maxMs = 0;
  const abort = note => { state = {...state, phase: 'aborted', note}; return state; };
  return {
    get state() { return state; },
    cancel() { if (state.phase === 'armed' || state.phase === 'running') abort('Cancelled.'); return state; },
    update(fix) {
      if (state.phase === 'finished' || state.phase === 'aborted') return state;
      const p = [fix?.lat, fix?.lon];
      if (!p.every(Number.isFinite) || !Number.isFinite(fix.t)) return state;
      const acc = Number.isFinite(fix.acc) ? fix.acc : Infinity;
      if (acc > c.maxAccM) return state.phase === 'running' ? abort('GPS too weak to time the run.') : {...state, note: 'Waiting for a stronger GPS signal.'};
      const here = trackAt(p, tracks, c.bufferM);
      if (!here) return state.phase === 'running' ? abort('Left the track. Runs only count on the track.') :
        (state = {...state, note: 'Track timing only works on a race track or drag strip.'});
      const speed = Number.isFinite(fix.speed) && fix.speed >= 0 ? fix.speed : (last ? distM(last.p, p) / Math.max(0.001, (fix.t - last.t) / 1000) : 0);
      if (state.phase === 'armed') {
        if (speed <= c.stillMs) { stopped = true; track = here; state = {...state, note: `Ready on ${here.name}. Go when safe.`, track: here.name}; }
        else if (stopped && speed >= c.goMs) {
          // start: the moment the car left the line, between the last still fix and this one
          const prev = last || {p, t: fix.t, speed: 0};
          const k = Math.max(0, Math.min(1, (c.stillMs - (prev.speed ?? 0)) / Math.max(0.001, speed - (prev.speed ?? 0))));
          t0 = prev.t + (fix.t - prev.t) * k;
          state = {...state, phase: 'running', note: 'Timing…', coveredM: distM(prev.p, p) * (1 - k), track: track.name};
          maxMs = speed;
        } else if (!stopped) state = {...state, note: 'Come to a stop at the start line first.'};
        last = {p, t: fix.t, speed};
        return state;
      }
      // running
      if ((fix.t - last.t) / 1000 > c.maxGapS) return abort('GPS dropped out during the run.');
      const step = distM(last.p, p), before = state.coveredM, after = before + step;
      const at = m => last.t + (fix.t - last.t) * ((m - before) / Math.max(0.001, step));
      const splits = state.splits.slice();
      for (const s of SPLITS) if (s.m < distanceM && before < s.m && after >= s.m) splits.push({...s, s: (at(s.m) - t0) / 1000});
      maxMs = Math.max(maxMs, speed);
      if (after >= distanceM) {
        const tEnd = at(distanceM), k = (distanceM - before) / Math.max(0.001, step);
        const trap = last.speed + (speed - last.speed) * k;
        state = {...state, phase: 'finished', note: 'Run complete.', coveredM: distanceM, splits,
          elapsedS: Math.round((tEnd - t0)) / 1000, trapMph: Math.round(trap * 2.23694 * 10) / 10,
          topMph: Math.round(maxMs * 2.23694 * 10) / 10, speedMs: speed};
      } else state = {...state, coveredM: after, splits, elapsedS: Math.round(fix.t - t0) / 1000, speedMs: speed};
      last = {p, t: fix.t, speed};
      return state;
    },
  };
}

// Leaderboard: best times first, one list per distance.
export const BOARD_KEY = 'roadlog.trackRuns.v1';
export function addRun(board, run) {
  const list = [...(board?.[run.distanceId] || []), run].sort((a, b) => a.elapsedS - b.elapsedS).slice(0, 50);
  return {...(board || {}), [run.distanceId]: list};
}
export function loadBoard(storage) { try { return JSON.parse(storage.getItem(BOARD_KEY)) || {}; } catch { return {}; } }
export function saveBoard(board, storage) { try { storage.setItem(BOARD_KEY, JSON.stringify(board)); } catch {} return board; }
