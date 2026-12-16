// Pure GPS-to-route geometry matching. Coordinates are [lat, lon].
// This module deliberately has no DOM, browser, storage, or provider dependencies.

import {hav, bearing, cumulative} from '../geo.js';

const validPoint = p => Array.isArray(p) && p.length >= 2 &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

function projectToSegment(point, a, b, segmentIndex, cum) {
  // Local equirectangular projection is accurate enough for a short road segment
  // and avoids expensive spherical calculations for every candidate.
  const latScale = 111195;
  const lonScale = latScale * Math.cos(point[0] * Math.PI / 180);
  const ax = (a[1] - point[1]) * lonScale;
  const ay = (a[0] - point[0]) * latScale;
  const bx = (b[1] - point[1]) * lonScale;
  const by = (b[0] - point[0]) * latScale;
  const dx = bx - ax, dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const fraction = length2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2)) : 0;
  const x = ax + fraction * dx, y = ay + fraction * dy;
  const segmentLength = cum[segmentIndex + 1] - cum[segmentIndex];
  return {
    distanceM: Math.hypot(x, y),
    alongM: cum[segmentIndex] + fraction * segmentLength,
    segmentIndex,
    fraction,
    snapped: [
      a[0] + (b[0] - a[0]) * fraction,
      a[1] + (b[1] - a[1]) * fraction,
    ],
    bearing: bearing(a, b),
  };
}

function scan(route, point, cum, start, end) {
  let best = null;
  for (let i = start; i < end; i++) {
    const candidate = projectToSegment(point, route.coords[i], route.coords[i + 1], i, cum);
    if (!best || candidate.distanceM < best.distanceM) best = candidate;
  }
  return best;
}

/**
 * Find the closest point on a route polyline.
 * @param {{coords:Array<[number,number]>,cum?:number[]}} route
 * @param {[number,number]} position [lat, lon]
 * @param {{previousSegmentIndex?:number,localWindow?:number,localMaxDistanceM?:number}} options
 */
export function matchPosition(route, position, options = {}) {
  if (!route || !Array.isArray(route.coords) || route.coords.length < 2)
    throw new TypeError('route must contain at least two coordinates');
  if (!validPoint(position)) throw new TypeError('position must be a valid [lat, lon] pair');
  if (!route.coords.every(validPoint)) throw new TypeError('route contains an invalid coordinate');

  const cum = Array.isArray(route.cum) && route.cum.length === route.coords.length
    ? route.cum : cumulative(route.coords);
  const last = Number.isInteger(options.previousSegmentIndex) ? options.previousSegmentIndex : null;
  const window = Number.isInteger(options.localWindow) ? Math.max(1, options.localWindow) : 40;
  const localMax = Number.isFinite(options.localMaxDistanceM) ? options.localMaxDistanceM : 100;

  if (last != null && last >= 0 && last < route.coords.length - 1) {
    const local = scan(route, position, cum, Math.max(0, last - window), Math.min(route.coords.length - 1, last + window + 1));
    // Prefer continuity while nearby; search the entire route again after a
    // large GPS jump so recovery and genuine reroutes can reacquire the route.
    if (local && local.distanceM <= localMax) return local;
  }
  return scan(route, position, cum, 0, route.coords.length - 1);
}
