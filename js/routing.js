// Search and routing against public OpenStreetMap services, plus spoken/written turn instructions.
import {SERVICES, NAV} from './config.js';
import {compass, hav} from './geo.js';

// Routing (OSRM today). Produces RouteSets in the shape proposed in docs/NAV-CONTRACT.md.
// When ChatGPT's js/nav/provider.js lands, the fetch/parse half of this file moves there and
// only the wording (stepText, spokenDist) stays here.
const fail = (code, msg) => Object.assign(new Error(msg || code), {code});

async function getJson(url, signal) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctl.abort(), SERVICES.timeoutMs);
  try {
    const res = await fetch(url, {signal: ctl.signal});
    if (!res.ok) throw fail(res.status === 400 ? 'no_route' : 'network', 'HTTP ' + res.status);
    try { return await res.json(); } catch (e) { throw fail('bad_response', 'not JSON'); }
  } catch (e) {
    if (e.code) throw e;
    if (signal?.aborted) throw fail('aborted');
    throw fail(ctl.signal.aborted ? 'timeout' : 'network', e.message);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}

const TYPES = {'depart': 'depart', 'arrive': 'arrive', 'turn': 'turn', 'new name': 'continue', 'continue': 'continue', 'merge': 'merge',
  'on ramp': 'on_ramp', 'off ramp': 'off_ramp', 'fork': 'fork', 'roundabout': 'roundabout', 'rotary': 'roundabout', 'roundabout turn': 'turn',
  'exit roundabout': 'exit_roundabout', 'exit rotary': 'exit_roundabout', 'end of road': 'end_of_road', 'notification': 'continue', 'use lane': 'continue'};
const MODS = {'left': 'left', 'slight left': 'slight_left', 'sharp left': 'sharp_left', 'right': 'right', 'slight right': 'slight_right',
  'sharp right': 'sharp_right', 'straight': 'straight', 'uturn': 'uturn'};
const okPt = c => Array.isArray(c) && c.length >= 2 && isFinite(c[0]) && isFinite(c[1]) && Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180;

// check an OSRM answer before trusting it
export function validateOsrm(js) {
  if (!js || typeof js !== 'object') throw fail('bad_response', 'empty');
  if (js.code === 'NoRoute' || js.code === 'NoSegment') throw fail('no_route', js.code);
  if (js.code !== 'Ok' || !Array.isArray(js.routes) || !js.routes.length) throw fail('bad_response', js.code || 'no routes');
  for (const r of js.routes) {
    const g = r?.geometry?.coordinates;
    if (!Array.isArray(g) || g.length < 2 || !g.every(okPt)) throw fail('bad_response', 'geometry');
    if (!(r.distance >= 0) || !(r.duration >= 0) || !Array.isArray(r.legs)) throw fail('bad_response', 'numbers');
    for (const l of r.legs) if (!Array.isArray(l.steps) || !l.steps.every(s => s?.maneuver && okPt(s.maneuver.location))) throw fail('bad_response', 'steps');
  }
  return js;
}

// OSRM route -> contract Route (plus the older field names the app and demo drive still read)
export function fromOsrm(r, i) {
  const geometry = r.geometry.coordinates.map(c => [c[1], c[0]]);
  const cumM = [0];
  for (let k = 1; k < geometry.length; k++) cumM.push(cumM[k - 1] + hav(geometry[k - 1], geometry[k]));
  let s = 90, w = 180, n = -90, e = -180;
  for (const [la, lo] of geometry) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  // place each maneuver on the line by walking forward to its nearest vertex
  let from = 0;
  const steps = r.legs.flatMap(l => l.steps).map((st, index) => {
    const loc = [st.maneuver.location[1], st.maneuver.location[0]];
    let best = from, bestD = Infinity;
    for (let k = from; k < geometry.length; k++) { const d = hav(loc, geometry[k]); if (d < bestD) { bestD = d; best = k; } if (d > bestD + 2000) break; }
    from = best;
    const type = TYPES[st.maneuver.type] || 'continue';
    const modifier = st.maneuver.modifier ? (MODS[st.maneuver.modifier] || null) : null;
    return {index, type: modifier === 'uturn' && type === 'continue' ? 'turn' : type, modifier, location: loc, atM: cumM[best],
      distanceM: st.distance, durationS: st.duration, name: st.name || '', ref: st.ref || '', destinations: st.destinations || '', exits: st.exits || '',
      roundaboutExit: st.maneuver.exit ?? null, bearingAfter: st.maneuver.bearing_after ?? null,
      // legacy names (sim.js, current progress code): remove once js/nav/* takes over
      at: cumM[best], dist: st.distance, dur: st.duration, mod: st.maneuver.modifier, said: {}};
  });
  const route = {id: 'r' + i, provider: 'osrm', trafficAware: false, distanceM: r.distance, durationS: r.duration,
    summary: r.legs.map(l => l.summary).filter(Boolean).join(', '), geometry, cumM, bounds: [[s, w], [n, e]], steps,
    // legacy names
    coords: geometry, cum: cumM, distance: r.distance, duration: r.duration, lastI: 0};
  return route;
}

// RouteSet: best route first, then alternatives the provider offers (the public OSRM demo usually gives none)
export async function routes(from, to, {alternatives = true, signal, tries = 2} = {}) {
  const url = `${SERVICES.router}${from[1].toFixed(6)},${from[0].toFixed(6)};${to[1].toFixed(6)},${to[0].toFixed(6)}?overview=full&geometries=geojson&steps=true${alternatives ? '&alternatives=3' : ''}`;
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const js = validateOsrm(await getJson(url, signal));
      return {routes: js.routes.slice(0, NAV.maxAlternatives || 3).map(fromOsrm), origin: from, destination: to, requestedAt: Date.now()};
    } catch (e) {
      err = e;
      if (['aborted', 'no_route', 'bad_response'].includes(e.code)) break;
      await new Promise(r => setTimeout(r, 800));
    }
  }
  throw err;
}

// one route (kept for callers that only need the best one)
export async function route(from, to, tries = 2, signal) { return (await routes(from, to, {alternatives: false, tries, signal})).routes[0]; }

export async function search(q, near, explicit = false) {
  try {
    const bias = near ? `&lat=${near[0].toFixed(4)}&lon=${near[1].toFixed(4)}` : '';
    const js = await getJson(`${SERVICES.geocoder}?q=${encodeURIComponent(q)}&limit=7&lang=en${bias}`);
    return (js.features || []).map(f => {
      const p = f.properties || {}, [lon, lat] = f.geometry.coordinates;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const name = p.name || street || p.city || 'Unnamed place';
      const sub = [p.name ? street : '', p.city || p.district || p.county, p.state, p.country === 'United States' ? '' : p.country]
        .filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ');
      return {name, sub, lat, lon};
    });
  } catch (e) {
    // Photon down: one Nominatim request (its policy allows ~1/sec, no type-ahead), so only on explicit search
    if (!explicit) throw e;
    const js = await getJson(`${SERVICES.geocoderFallback}?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`);
    return js.map(p => ({name: p.name || p.display_name.split(',')[0], sub: p.display_name.split(',').slice(1, 4).join(',').trim(), lat: +p.lat, lon: +p.lon}));
  }
}

const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

export function stepText(s, destName) {
  if (!s) return '';
  const road = s.name && s.ref && !s.name.includes(s.ref) ? `${s.name} (${s.ref})` : (s.name || s.ref || '');
  const onto = road ? ' onto ' + road : '';
  const m = s.modifier;
  const turn = {'uturn': 'Make a U-turn', 'sharp_right': 'Turn sharp right', 'right': 'Turn right', 'slight_right': 'Bear right', 'straight': 'Go straight',
    'slight_left': 'Bear left', 'left': 'Turn left', 'sharp_left': 'Turn sharp left'}[m] || 'Continue';
  const side = /left/.test(m || '') ? 'left' : /right/.test(m || '') ? 'right' : '';
  switch (s.type) {
    case 'depart': return `Head ${compass(s.bearingAfter || 0)}${road ? ' on ' + road : ''}`;
    case 'arrive': return 'Arrive at ' + (destName || 'your destination') + (side ? `, on the ${side}` : '');
    case 'continue': return (side || m === 'uturn' ? turn : 'Continue') + (road ? (side ? ' onto ' : ' on ') + road : '');
    case 'merge': return 'Merge' + (side ? ' ' + side : '') + onto;
    case 'on_ramp': return 'Take the ramp' + (side ? ' on the ' + side : '') + (road ? ' to ' + road : s.destinations ? ' toward ' + s.destinations : '');
    case 'off_ramp': return 'Take exit' + (s.exits ? ' ' + s.exits.split(';')[0] : '') + (side ? ' on the ' + side : '') + (s.destinations ? ' toward ' + s.destinations : road ? ' to ' + road : '');
    case 'fork': return 'Keep ' + (side || 'straight') + ' at the fork' + onto;
    case 'roundabout': return `At the roundabout, take the ${ord(s.roundaboutExit || 1)} exit${onto}`;
    case 'exit_roundabout': return 'Exit the roundabout' + onto;
    case 'end_of_road': return turn + ' at the end of the road' + onto;
    default: return turn + onto;
  }
}

export function spokenDist(m) {
  const mi = m / 1609.344;
  if (mi < 0.15) return Math.round(m * 3.28084 / 100) * 100 + ' feet';
  if (mi < 0.95) return ({0.25: 'a quarter mile', 0.5: 'half a mile', 0.75: 'three quarters of a mile'})[Math.round(mi * 4) / 4] || 'a quarter mile';
  return Math.round(mi) + (Math.round(mi) === 1 ? ' mile' : ' miles');
}
