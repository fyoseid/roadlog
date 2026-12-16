// OSRM adapter. Converts provider-specific responses into the shared RouteSet contract.
import {SERVICES, NAV} from '../config.js';
import {cumulative} from '../geo.js';
import {matchPosition} from './matching.js';

const TYPE_MAP = {
  'new name': 'continue', 'on ramp': 'on_ramp', 'off ramp': 'off_ramp',
  'end of road': 'end_of_road', 'exit roundabout': 'exit_roundabout',
  rotary: 'roundabout', 'exit rotary': 'exit_roundabout',
};
const MODIFIERS = new Set(['left','slight left','sharp left','right','slight right','sharp right','straight','uturn']);
const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function convertRoute(raw, index) {
  if (!Array.isArray(raw.geometry?.coordinates) || raw.geometry.coordinates.length < 2 ||
      !raw.geometry.coordinates.every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) ||
      !Number.isFinite(raw.distance) || !Number.isFinite(raw.duration))
    throw fail('bad_response', 'Routing provider returned an invalid route');
  const geometry = raw.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  if (!geometry.every(validPoint)) throw fail('bad_response', 'Route geometry contains invalid coordinates');
  const cumM = cumulative(geometry);
  const route = {geometry, coords: geometry, cumM, cum: cumM};
  const steps = [];
  for (const leg of raw.legs || []) for (const s of leg.steps || []) {
    const m = s.maneuver || {};
    const location = Array.isArray(m.location) ? [m.location[1], m.location[0]] : null;
    if (!validPoint(location)) continue;
    const projected = matchPosition(route, location);
    const rawType = m.type || 'continue', rawModifier = m.modifier || null;
    steps.push({
      index: steps.length,
      type: TYPE_MAP[rawType] || rawType.replaceAll(' ', '_'),
      modifier: MODIFIERS.has(rawModifier) ? rawModifier.replaceAll(' ', '_') : null,
      location, atM: projected.alongM,
      distanceM: Number(s.distance) || 0, durationS: Number(s.duration) || 0,
      name: s.name || '', ref: s.ref || '', destinations: s.destinations || '',
      exits: s.exits || '', roundaboutExit: Number.isFinite(m.exit) ? m.exit : null,
      bearingAfter: Number.isFinite(m.bearing_after) ? m.bearing_after : null,
      // Temporary compatibility aliases for the existing app and voice helpers.
      at: projected.alongM, dist: Number(s.distance) || 0, dur: Number(s.duration) || 0,
      mod: rawModifier, exit: m.exit, bearing: m.bearing_after,
      dest: s.destinations || '', said: {},
    });
  }
  const b = raw.bounds;
  const bounds = Array.isArray(b) && b.length === 4 ? [[b[1], b[0]], [b[3], b[2]]] : [
    [Math.min(...geometry.map(p => p[0])), Math.min(...geometry.map(p => p[1]))],
    [Math.max(...geometry.map(p => p[0])), Math.max(...geometry.map(p => p[1]))],
  ];
  const summary = (raw.legs || []).map(l => l.summary).filter(Boolean).join(', ');
  return {
    id: 'r' + index, provider: 'osrm', trafficAware: false,
    distanceM: raw.distance, durationS: raw.duration, summary,
    geometry, coords: geometry, cumM, cum: cumM, bounds, steps,
    // Temporary legacy aliases.
    distance: raw.distance, duration: raw.duration, lastI: 0,
  };
}

export async function route({origin, destination, alternatives = true, heading, signal} = {}) {
  if (!validPoint(origin) || !validPoint(destination))
    throw new TypeError('origin and destination must be [lat, lon] coordinate pairs');
  const maxRoutes = Math.max(1, Math.min(3, Number(NAV.maxAlternatives) || 3));
  // OSRM's integer is the number of alternatives in addition to the primary route.
  const altParam = alternatives ? Math.max(0, maxRoutes - 1) : false;
  const coords = [origin, destination].map(([lat, lon]) => `${lon},${lat}`).join(';');
  const headingParam = Number.isFinite(heading)
    ? `&bearings=${encodeURIComponent(`${Math.round(((heading % 360) + 360) % 360)},45;`)}` : '';
  const url = `${SERVICES.router}${coords}?overview=full&geometries=geojson&steps=true&alternatives=${altParam}${headingParam}`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, SERVICES.timeoutMs || 10000);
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
    if (!response.ok) throw fail('network', `Routing service returned HTTP ${response.status}`);
    let data;
    try { data = await response.json(); }
    catch (e) { throw fail('bad_response', 'Routing service returned invalid JSON', e); }
    if (data.code === 'NoRoute') throw fail('no_route', 'No driving route was found');
    if (data.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes.length)
      throw fail('bad_response', data.message || 'Routing service returned no valid routes');
    const routes = data.routes.slice(0, alternatives ? maxRoutes : 1).map(convertRoute);
    return {routes, origin: origin.slice(), destination: destination.slice(), requestedAt: Date.now()};
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export const provider = {route};
