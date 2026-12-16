// Pure GPS-to-route geometry matching. Coordinates are [lat, lon].
import {bearing, cumulative} from '../geo.js';

const validPoint = p => Array.isArray(p) && p.length >= 2 &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
  Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

function routeGeometry(route) {
  const geometry = route?.geometry || route?.coords;
  if (!Array.isArray(geometry) || geometry.length < 2)
    throw new TypeError('route must contain at least two coordinates');
  if (!geometry.every(validPoint)) throw new TypeError('route contains an invalid coordinate');
  const supplied = route.cumM || route.cum;
  const cumM = Array.isArray(supplied) && supplied.length === geometry.length &&
    supplied.every(Number.isFinite) && supplied.every((v, i) => i === 0 ? v === 0 : v >= supplied[i - 1])
    ? supplied : cumulative(geometry);
  return {geometry, cumM};
}

function project(point, a, b, segmentIndex, cumM) {
  const latScale = 111195;
  const lonScale = latScale * Math.cos(point[0] * Math.PI / 180);
  const ax = (a[1] - point[1]) * lonScale, ay = (a[0] - point[0]) * latScale;
  const bx = (b[1] - point[1]) * lonScale, by = (b[0] - point[0]) * latScale;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const fraction = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  const x = ax + fraction * dx, y = ay + fraction * dy;
  return {
    distanceM: Math.hypot(x, y),
    alongM: cumM[segmentIndex] + fraction * (cumM[segmentIndex + 1] - cumM[segmentIndex]),
    segmentIndex, fraction,
    snapped: [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction],
    bearing: bearing(a, b),
  };
}

/** Return the nearest point on route geometry, preferring local continuity when possible. */
export function matchPosition(route, position, options = {}) {
  if (!validPoint(position)) throw new TypeError('position must be a valid [lat, lon] pair');
  const {geometry, cumM} = routeGeometry(route);
  const last = options.previousSegmentIndex;
  const scan = (from, to) => {
    const candidates = [];
    let minDistance = Infinity;
    for (let i = from; i < to; i++) {
      const candidate = project(position, geometry[i], geometry[i + 1], i, cumM);
      candidates.push(candidate);
      if (candidate.distanceM < minDistance) minDistance = candidate.distanceM;
    }
    if (!candidates.length) return null;

    // On overlapping geometry (especially U-turns), position alone cannot
    // distinguish two route legs. At driving speed, use the device heading
    // to choose the correctly oriented leg among candidates close to the
    // nearest projection. This does not override a materially closer road.
    const hasHeading = Number.isFinite(options.heading);
    const headingWindowM = Number.isFinite(options.headingWindowM)
      ? Math.max(0, options.headingWindowM) : 8;
    const eligible = hasHeading
      ? candidates.filter(c => c.distanceM <= minDistance + headingWindowM)
      : candidates.filter(c => c.distanceM <= minDistance + 0.01);
    const headingDelta = c => {
      if (!hasHeading) return 0;
      return Math.abs(((options.heading - c.bearing + 540) % 360) - 180);
    };
    eligible.sort((x, y) => {
      const delta = headingDelta(x) - headingDelta(y);
      if (Math.abs(delta) > 0.1) return delta;
      if (options.preferForward && x.segmentIndex !== y.segmentIndex)
        return y.segmentIndex - x.segmentIndex;
      if (Number.isInteger(last)) {
        const continuity = Math.abs(x.segmentIndex - last) - Math.abs(y.segmentIndex - last);
        if (continuity) return continuity;
      }
      return x.distanceM - y.distanceM;
    });
    return eligible[0];
  };
  const window = Number.isInteger(options.localWindow) ? Math.max(1, options.localWindow) : 40;
  if (Number.isInteger(last) && last >= 0 && last < geometry.length - 1) {
    const local = scan(Math.max(0, last - window), Math.min(geometry.length - 1, last + window + 1));
    // A clipped search at the edge of a densely sampled window can return
    // an old point despite a closer segment outside it. Keep the local fast
    // path only when the match is close and cannot point beyond its boundary.
    const from = Math.max(0, last - window), to = Math.min(geometry.length - 1, last + window + 1);
    const edge = (from > 0 && local?.segmentIndex === from) ||
      (to < geometry.length - 1 && local?.segmentIndex === to - 1);
    if (local && !edge && local.distanceM <= (options.localMaxDistanceM ?? 15)) return local;
  }
  return scan(0, geometry.length - 1);
}
