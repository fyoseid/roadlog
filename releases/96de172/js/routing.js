// Search and routing against public OpenStreetMap services, plus spoken/written turn instructions.
import {SERVICES} from './config.js';
import {compass} from './geo.js';
import * as provider from './nav/provider.js';

// Routing: thin wrappers over js/nav/provider.js (OSRM fetch, checks and conversion live there),
// plus the wording of turn instructions (stepText, spokenDist).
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

// RouteSet from the navigation provider (js/nav/provider.js, ChatGPT), with one retry on
// network trouble. Best route first, then any alternatives the provider offers.
export async function routes(from, to, {alternatives = true, signal, tries = 2, heading, stops = [], avoid = []} = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    try { return await provider.route({origin: from, destination: to, stops, alternatives, heading, signal, avoid}); }
    catch (e) {
      err = e;
      if (!['network', 'timeout'].includes(e.code) || signal?.aborted) break;
      await new Promise(r => setTimeout(r, 800));
    }
  }
  throw err;
}

// Try every alternative the provider is willing to return, then fall back
// to an unconstrained heading only if the constrained request finds no road.
// stops: the stops still to visit (reroute.remainingStops), kept on every reroute.
// avoid: the driver's avoid choices (route.avoidRequested), also kept on every reroute.
export async function rerouteRoutes(from,to,{heading,signal,stops=[],avoid=[]}={}) {
  try { return await routes(from,to,{alternatives:true,signal,tries:1,heading,stops,avoid}); }
  catch(e) {
    if(e.code!=='no_route'||!Number.isFinite(heading)||signal?.aborted)throw e;
    return routes(from,to,{alternatives:true,signal,tries:1,stops,avoid});
  }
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
    case 'waypoint': return (s.stopName ? `Arrive at ${s.stopName}` : `Arrive at stop ${(s.stopIndex ?? 0) + 1}`) + (side ? `, on the ${side}` : '');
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
  if (mi < 0.2) return Math.round(m * 3.28084 / 100) * 100 + ' feet';
  if (mi < 0.95) return ({0.25: 'a quarter mile', 0.5: 'half a mile', 0.75: 'three quarters of a mile'})[Math.round(mi * 4) / 4] || 'a quarter mile';
  return Math.round(mi) + (Math.round(mi) === 1 ? ' mile' : ' miles');
}

// Spoken wording for a guidance cue (js/nav/guidance.js): advance/prepare/now/arrive.
// Spoken lane advice from step.lanes (left to right): "Use the left 2 lanes", "Use the right lane",
// "Use any of the middle 3 lanes". Empty when there is no lane data or nothing to choose.
const NUM = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
export function laneHint(lanes) {
  if (!Array.isArray(lanes) || lanes.length < 2) return '';
  const ok = lanes.map(l => !!l.valid), n = ok.filter(Boolean).length;
  if (!n || n === lanes.length) return '';
  const first = ok.indexOf(true), last = ok.lastIndexOf(true);
  if (last - first + 1 !== n) return '';                 // usable lanes not side by side: don't guess
  const count = n === 1 ? 'lane' : `${NUM[n] || n} lanes`;
  if (first === 0) return `Use the left ${n === 1 ? '' : (NUM[n] || n) + ' '}lane${n === 1 ? '' : 's'}`;
  if (last === lanes.length - 1) return `Use the right ${n === 1 ? '' : (NUM[n] || n) + ' '}lane${n === 1 ? '' : 's'}`;
  return n === 1 ? 'Use the middle lane' : `Use the middle ${count}`;
}
export function cueText(cue, destName) {
  if (!cue?.step) return '';
  const s = cue.step;
  if (cue.stage === 'arrive') {
    const side = /left/.test(s.modifier || '') ? ' on the left' : /right/.test(s.modifier || '') ? ' on the right' : ' ahead';
    return `${destName || 'Your destination'} is${side}`;
  }
  const text = stepText(s, destName);
  let head = cue.stage === 'now' || !(cue.distanceM > 0) ? text : `In ${spokenDist(cue.distanceM)}, ${text}`;
  // lane advice on the early cues only; at the maneuver itself it is too late to change lanes
  const lanes = cue.stage === 'now' ? '' : laneHint(s.lanes);
  if (lanes) head += `. ${lanes}`;
  if (!cue.then?.step) return head;
  const n = cue.then.step, nt = n.type === 'arrive' ? `arrive at ${destName || 'your destination'}` : stepText(n, destName);
  return `${head}, then ${nt.charAt(0).toLowerCase() + nt.slice(1)}`;
}

// ---- Route plans (Claude, engine): reverse, round trip, fastest/shortest labels ----
// A plan is {origin:[lat,lon], destination:[lat,lon], stops:[[lat,lon],...]}.
// Reverse: drive the same places backwards (stops in reverse order).
export function reversePlan({origin, destination, stops = []}) {
  return {origin: destination.slice(), destination: origin.slice(), stops: stops.slice().reverse().map(p => p.slice())};
}
// Round trip / out-and-back: go to the destination (and any stops) and come back to the start.
// The destination becomes the last stop, so the whole loop is one route that keeps one-way rules.
// Fails with code 'too_many_stops' when the loop would exceed the provider's stop limit.
export const MAX_ROUND_TRIP_STOPS = provider.MAX_STOPS - 1;
export function roundTripPlan({origin, destination, stops = []}) {
  const all = [...stops.map(p => p.slice()), destination.slice()];
  if (all.length > provider.MAX_STOPS) throw Object.assign(new Error(`A round trip can have at most ${provider.MAX_STOPS - 1} stops`), {code: 'too_many_stops'});
  return {origin: origin.slice(), destination: origin.slice(), stops: all, roundTrip: true};
}
// Round trips: names the turnaround stop (the last stop) so turn text says "Arrive at <place>" instead of "stop N".
export function markRoundTrip(set, turnaroundName) {
  for (const r of set?.routes || []) {
    r.roundTrip = true;
    const last = (r.stops?.length ?? 0) - 1;
    for (const s of r.steps || []) if (s.type === 'waypoint' && s.stopIndex === last && turnaroundName) s.stopName = turnaroundName;
  }
  if (set) set.roundTrip = true;
  return set;
}
export async function planRoutes(plan, opts = {}) {
  const set = await routes(plan.origin, plan.destination, {...opts, stops: plan.stops || []});
  if (plan.roundTrip) { set.roundTrip = true; for (const r of set.routes) r.roundTrip = true; }
  return labelRoutes(set);
}
// Marks the fastest and the shortest route of a set (route.labels), so the preview can say which is which.
// One route can be both. Ties go to the earlier route.
export function labelRoutes(set) {
  const rs = set?.routes || [];
  for (const r of rs) r.labels = [];
  if (!rs.length) return set;
  const pick = key => rs.reduce((b, r) => (r[key] < b[key] ? r : b), rs[0]);
  pick('durationS').labels.push('fastest');
  if (rs.length > 1) pick('distanceM').labels.push('shortest');
  return set;
}
