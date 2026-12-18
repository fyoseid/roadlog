// OSRM adapter. Converts provider-specific responses into the shared RouteSet contract.
import {SERVICES, NAV} from '../config.js';
import {cumulative} from '../geo.js';
import {matchPosition} from './matching.js';

const TYPE_MAP = {
  'new name': 'continue', 'use lane': 'continue', notification: 'continue',
  'on ramp': 'on_ramp', 'off ramp': 'off_ramp',
  'end of road': 'end_of_road', 'exit roundabout': 'exit_roundabout',
  rotary: 'roundabout', 'exit rotary': 'exit_roundabout',
};
// 'waypoint' = reaching an intermediate stop of a multi-stop route (provider 'arrive' of a non-final leg)
const STEP_TYPES = new Set(['depart','turn','continue','merge','on_ramp','off_ramp','fork',
  'roundabout','exit_roundabout','end_of_road','arrive','waypoint']);
export const MAX_STOPS = 8;
// Road types a driver can ask to avoid. Only Mapbox can honour them; the free OSRM demo server cannot.
export const AVOID_TYPES = Object.freeze(['motorway', 'toll', 'ferry']);
const MODIFIERS = new Set(['left','slight left','sharp left','right','slight right','sharp right','straight','uturn']);
const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

// Lane guidance for a maneuver, from the lanes approaching its intersection (OSRM and Mapbox both send them
// on steps[].intersections[0].lanes). [{dirs:['left'|'slight_left'|'straight'|...], valid:boolean}] left to right,
// or null when there is nothing to choose (no lane data, or every lane works).
const LANE_DIRS = new Set(['uturn', 'sharp_left', 'left', 'slight_left', 'straight', 'slight_right', 'right', 'sharp_right']);
export function stepLanes(rawStep) {
  const lanes = rawStep?.intersections?.[0]?.lanes;
  if (!Array.isArray(lanes) || lanes.length < 2) return null;
  const out = lanes.map(l => {
    const dirs = (Array.isArray(l?.indications) ? l.indications : []).map(d => String(d).replaceAll(' ', '_')).map(d => d === 'none' ? 'straight' : d).filter(d => LANE_DIRS.has(d));
    return {dirs: dirs.length ? [...new Set(dirs)] : ['straight'], valid: l?.valid === true};
  });
  const ok = out.filter(l => l.valid).length;
  return ok > 0 && ok < out.length ? out : null;
}
function convertRoute(raw, index) {
  if (!Array.isArray(raw.geometry?.coordinates) || raw.geometry.coordinates.length < 2 ||
      !raw.geometry.coordinates.every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) ||
      !Number.isFinite(raw.distance) || raw.distance < 0 || !Number.isFinite(raw.duration) || raw.duration < 0)
    throw fail('bad_response', 'Routing provider returned an invalid route');
  const geometry = raw.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  if (!geometry.every(validPoint)) throw fail('bad_response', 'Route geometry contains invalid coordinates');
  const cumM = cumulative(geometry);
  const route = {geometry, coords: geometry, cumM, cum: cumM};
  const steps = [];
  let previousStepSegment = 0, previousStepAtM = 0;
  const rawLegs = raw.legs || [], legs = [];
  rawLegs.forEach((leg, li) => { for (const s of leg.steps || []) {
    const m = s.maneuver || {};
    const lastLeg = li === rawLegs.length - 1;
    // A multi-stop route has a depart/arrive pair at every stop. Keep one 'waypoint' step for the
    // stop and drop the extra depart, so guidance gives a single cue and arrival stays at the end.
    if (li > 0 && m.type === 'depart') continue;
    const location = Array.isArray(m.location) ? [m.location[1], m.location[0]] : null;
    if (!validPoint(location)) continue;
    // A departure maneuver belongs to the route origin. On a loop or
    // out-and-back route, its coordinate may also occur at the final segment;
    // nearest-point matching with a forward tie-break would incorrectly place
    // departure at the end. Anchor it explicitly, then match later maneuvers
    // against the ordered route as usual.
    const projected = m.type === 'depart' && li === 0
      ? {segmentIndex: 0, alongM: 0}
      : matchPosition(route, location, {previousSegmentIndex: previousStepSegment, localWindow: 80, preferForward: true});
    previousStepSegment = projected.segmentIndex;
    const atM = Math.max(previousStepAtM, projected.alongM);
    previousStepAtM = atM;
    const rawType = m.type || 'continue', rawModifier = m.modifier || null;
    const normalizedType = rawType === 'arrive' && !lastLeg ? 'waypoint' : TYPE_MAP[rawType] || rawType.replaceAll(' ', '_');
    if (rawType === 'arrive') legs.push({index: li, endAtM: atM, distanceM: Number(leg.distance) || 0, durationS: Number(leg.duration) || 0, stop: location, final: lastLeg});
    steps.push({
      index: steps.length,
      type: STEP_TYPES.has(normalizedType) ? normalizedType : 'continue',
      providerType: rawType,
      modifier: MODIFIERS.has(rawModifier) ? rawModifier.replaceAll(' ', '_') : null,
      location, atM,
      distanceM: Number(s.distance) || 0, durationS: Number(s.duration) || 0,
      name: s.name || '', ref: s.ref || '', destinations: s.destinations || '',
      exits: s.exits || '', roundaboutExit: Number.isFinite(m.exit) ? m.exit : null,
      bearingAfter: Number.isFinite(m.bearing_after) ? m.bearing_after : null,
      lanes: stepLanes(s),
      // Temporary compatibility aliases for the existing app and voice helpers.
      at: atM, dist: Number(s.distance) || 0, dur: Number(s.duration) || 0,
      mod: rawModifier, exit: m.exit, bearing: m.bearing_after,
      dest: s.destinations || '', said: {},
      ...(normalizedType === 'waypoint' ? {stopIndex: li} : {}),
    });
  } });
  // the final leg always ends at the route end, whatever the provider's arrive position
  if (legs.length && legs[legs.length - 1].final) legs[legs.length - 1].endAtM = cumM[cumM.length - 1];
  const b = raw.bounds;
  let south = Infinity, west = Infinity, north = -Infinity, east = -Infinity;
  for (const [lat, lon] of geometry) {
    south = Math.min(south, lat); west = Math.min(west, lon);
    north = Math.max(north, lat); east = Math.max(east, lon);
  }
  const bounds = Array.isArray(b) && b.length === 4 &&
    b.every(Number.isFinite) && b[1] <= b[3] && b[0] <= b[2]
    ? [[b[1], b[0]], [b[3], b[2]]] : [[south, west], [north, east]];
  const summary = (raw.legs || []).map(l => l.summary).filter(Boolean).join(', ');
  return {
    id: 'r' + index, provider: 'osrm', trafficAware: false,
    distanceM: raw.distance, durationS: raw.duration, summary,
    geometry, coords: geometry, cumM, cum: cumM, bounds, steps, legs,
    // Temporary legacy aliases.
    distance: raw.distance, duration: raw.duration, lastI: 0,
  };
}

// stops: optional intermediate [lat, lon] points, visited in order (at most MAX_STOPS).
// The public OSRM server returns no alternatives for multi-stop requests, so none are asked for.
// departAt (ms): ask Mapbox for a traffic forecast for that departure (ignored by OSRM, which has no
// traffic). The set carries departAt only when the forecast was really asked for.
async function routeFrom(kind, {origin, destination, stops = [], alternatives = true, heading, signal, avoid = [], departAt} = {}) {
  if (!Array.isArray(avoid) || !avoid.every(a => AVOID_TYPES.includes(a)))
    throw new TypeError(`avoid must list only ${AVOID_TYPES.join(', ')}`);
  avoid = [...new Set(avoid)];
  const applied = kind === 'mapbox' ? avoid : [];
  if (!validPoint(origin) || !validPoint(destination))
    throw new TypeError('origin and destination must be [lat, lon] coordinate pairs');
  if (!Array.isArray(stops) || stops.length > MAX_STOPS || !stops.every(validPoint))
    throw new TypeError(`stops must be up to ${MAX_STOPS} [lat, lon] coordinate pairs`);
  if (stops.length) alternatives = false;
  const maxRoutes = Math.max(1, Math.min(3, Number(NAV.maxAlternatives) || 3));
  // OSRM's integer is the number of alternatives in addition to the primary route.
  const altParam = alternatives ? Math.max(0, maxRoutes - 1) : false;
  const coords = [origin, ...stops, destination].map(([lat, lon]) => `${lon},${lat}`).join(';');
  const headingParam = Number.isFinite(heading)
    ? `&bearings=${encodeURIComponent(`${Math.round(((heading % 360) + 360) % 360)},45` + ';'.repeat(stops.length + 1))}` : '';
  const forecastAt = kind === 'mapbox' && Number.isFinite(departAt) ? departAt : null;
  const departParam = forecastAt === null ? '' : `&depart_at=${new Date(forecastAt).toISOString().slice(0, 19)}Z`;
  const url = kind === 'mapbox'
    // Mapbox returns at most 1 alternative; annotations give per-segment congestion for the map and delay
    ? `${SERVICES.mapbox.directions}${coords}?overview=full&geometries=geojson&steps=true&alternatives=${alternatives ? 'true' : 'false'}&annotations=congestion,duration,maxspeed${applied.length ? `&exclude=${applied.join(',')}` : ''}${headingParam}${departParam}&access_token=${encodeURIComponent(SERVICES.mapbox.token)}`
    : `${SERVICES.router}${coords}?overview=full&geometries=geojson&steps=true&alternatives=${altParam}${headingParam}`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, (kind === 'mapbox' ? SERVICES.mapbox?.timeoutMs : SERVICES.timeoutMs) || 10000);
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', onAbort, {once: true});
  try {
    let response;
    try { response = await fetch(url, {signal: controller.signal}); }
    catch (e) {
      if (signal?.aborted) throw fail('aborted', 'Routing request was aborted', e);
      if (timedOut) throw fail('timeout', 'Routing request timed out', e);
      throw fail('network', 'Could not reach the routing service', e);
    }
    let data = null;
    try { data = await response.json(); }
    catch (e) {
      if (!response.ok) throw fail(response.status >= 500 ? 'network' : 'bad_response',
        `Routing service returned HTTP ${response.status}`, e);
      throw fail('bad_response', 'Routing service returned invalid JSON', e);
    }
    if (data?.code === 'NoRoute' || data?.code === 'NoSegment')
      throw fail('no_route', data.message || 'No driving route was found');
    if (response.status === 401 || response.status === 403 || response.status === 429)
      throw fail(response.status === 429 ? 'rate_limited' : 'unauthorized', data?.message || `Routing service returned HTTP ${response.status}`);
    if (!response.ok)
      throw fail(response.status >= 500 ? 'network' : 'bad_response',
        data?.message || `Routing service returned HTTP ${response.status}`);
    if (data?.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes.length)
      throw fail('bad_response', data?.message || 'Routing service returned no valid routes');
    const routes = data.routes.slice(0, alternatives ? maxRoutes : 1).map((r, i) => kind === 'mapbox' ? withTraffic(convertRoute(r, i), r) : convertRoute(r, i)).sort((a,b) => a.durationS - b.durationS || a.distanceM - b.distanceM);
    for (const r of routes) { r.stops = stops.map(p => p.slice()); r.avoid = applied.slice(); r.avoidRequested = avoid.slice(); }
    return {routes, provider: kind, trafficAware: kind === 'mapbox', avoid: applied.slice(), avoidRequested: avoid.slice(), origin: origin.slice(), destination: destination.slice(), stops: stops.map(p => p.slice()), requestedAt: Date.now(), ...(forecastAt === null ? {} : {departAt: forecastAt})};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}


// Route with live traffic when a Mapbox token is set; otherwise (or if Mapbox fails for any reason
// but a cancel or "no road") the OSRM demo server, so navigation never depends on the traffic service.
export const trafficConfigured = () => typeof SERVICES.mapbox?.token === 'string' && SERVICES.mapbox.token.length > 0;
// avoid: road types to stay off. If no route exists without them, the route that uses them is returned
// with set.avoidRelaxed = true. On OSRM (no token, or Mapbox down) nothing can be avoided: set.avoid is [],
// while set.avoidRequested keeps the request, so the screen can say so and reroutes keep asking for it.
export async function route(opts = {}) {
  if (!trafficConfigured()) return routeFrom('osrm', opts);
  try { return await routeFrom('mapbox', opts); }
  catch (e) {
    if (e.code === 'no_route' && opts.avoid?.length) {
      const set = await routeFrom('mapbox', {...opts, avoid: []});
      set.avoidRequested = [...new Set(opts.avoid)]; set.avoidRelaxed = true;
      for (const r of set.routes) { r.avoidRequested = set.avoidRequested.slice(); r.avoidRelaxed = true; }
      return set;
    }
    if (e instanceof TypeError || e.code === 'aborted' || e.code === 'no_route') throw e;
    const set = await routeFrom('osrm', opts);
    set.trafficError = e.code || 'error';
    for (const r of set.routes) r.trafficError = set.trafficError;
    return set;
  }
}

// Traffic data from a Mapbox route: typical (no-traffic) duration, the delay traffic adds, and
// congestion runs along the route as [{fromM, toM, level}] with level low|moderate|heavy|severe|unknown.
const LEVELS = new Set(['low', 'moderate', 'heavy', 'severe', 'unknown']);
function withTraffic(route, raw) {
  const typical = Number(raw.duration_typical);
  route.provider = 'mapbox'; route.trafficAware = true;
  route.durationTypicalS = Number.isFinite(typical) && typical > 0 ? typical : null;
  route.trafficDelayS = route.durationTypicalS == null ? null : Math.max(0, route.durationS - route.durationTypicalS);
  const levels = [];
  for (const leg of raw.legs || []) for (const c of leg.annotation?.congestion || []) levels.push(LEVELS.has(c) ? c : 'unknown');
  const segs = [], n = route.cumM.length - 1;
  // one congestion value per geometry segment; if the counts disagree the data can't be placed: none
  if (levels.length === n) for (let i = 0; i < n; i++) {
    const last = segs[segs.length - 1];
    if (last && last.level === levels[i]) last.toM = route.cumM[i + 1];
    else segs.push({fromM: route.cumM[i], toM: route.cumM[i + 1], level: levels[i]});
  }
  route.traffic = segs;
  route.routeSigns = routeSigns(route, raw);
  route.speedLimits = speedLimits(route, raw);
  return route;
}

// Traffic lights, stop/yield signs and railroad crossings Mapbox reports at intersections along the
// route, already in our direction of travel. [{id, type, lat, lon, atM, direction:'matches', source:'route'}]
// type uses the same names as road data: traffic_signals | stop | give_way | level_crossing.
const FLAG_TYPES = [['traffic_signal', 'traffic_signals'], ['stop_sign', 'stop'], ['yield_sign', 'give_way'], ['railway_crossing', 'level_crossing']];
function routeSigns(route, raw) {
  const out = []; let prevSeg = 0, prevAt = 0;
  for (const leg of raw.legs || []) for (const step of leg.steps || []) for (const x of step.intersections || []) {
    const types = FLAG_TYPES.filter(([flag]) => x?.[flag] === true).map(([, type]) => type);
    if (!types.length || !Array.isArray(x.location)) continue;
    const loc = [x.location[1], x.location[0]];
    if (!validPoint(loc)) continue;
    let m; try { m = matchPosition(route, loc, {previousSegmentIndex: prevSeg, localWindow: 80, preferForward: true}); } catch { continue; }
    if (!m || !(m.distanceM <= 25)) continue;
    prevSeg = m.segmentIndex; const atM = Math.max(prevAt, m.alongM); prevAt = atM;
    for (const type of types) out.push({id: `route:${type}:${loc[0].toFixed(6)},${loc[1].toFixed(6)}`, type, lat: loc[0], lon: loc[1], atM, direction: 'matches', source: 'route'});
  }
  return out;
}
// Posted speed limits along the route from Mapbox's maxspeed annotation, one value per geometry segment,
// merged into runs [{fromM, toM, limit}] with limit in mph (null where unknown or no limit is posted).
function speedLimits(route, raw) {
  const vals = [];
  for (const leg of raw.legs || []) for (const v of leg.annotation?.maxspeed || []) {
    const n = Number(v?.speed);
    vals.push(!v || v.unknown || v.none || !(n > 0) ? null : Math.round(v.unit === 'mph' ? n : n / 1.609344));
  }
  const n = route.cumM.length - 1, runs = [];
  if (vals.length !== n) return [];
  for (let i = 0; i < n; i++) {
    const last = runs[runs.length - 1];
    if (last && last.limit === vals[i]) last.toM = route.cumM[i + 1];
    else runs.push({fromM: route.cumM[i], toM: route.cumM[i + 1], limit: vals[i]});
  }
  return runs.some(r => r.limit !== null) ? runs : [];
}
// The posted limit (mph) at a distance along the route, or null.
export function routeLimitAt(route, alongM) {
  if (!Array.isArray(route?.speedLimits) || !Number.isFinite(alongM)) return null;
  const r = route.speedLimits.find(x => alongM >= x.fromM && alongM < x.toM);
  return r ? r.limit : null;
}

export const provider = {route};
