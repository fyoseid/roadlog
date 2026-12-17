const R = 6371000;
export const rad = d => d * Math.PI / 180;

// metres between [lat, lon] points
export function hav(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function bearing(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export const compass = b => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(((b % 360) + 360) % 360 / 45) % 8];

// cumulative metres along a polyline
export function cumulative(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
  return cum;
}

// nearest point on a route; returns {dist, along, i}. route.lastI speeds up the next search.
export function snap(route, p) {
  const c = route.coords, cum = route.cum, k = Math.cos(rad(p[0]));
  let best = {dist: Infinity, along: 0, i: 0};
  const scan = (a, b) => {
    for (let i = a; i < b; i++) {
      const ax = (c[i][1] - p[1]) * k, ay = c[i][0] - p[0], bx = (c[i + 1][1] - p[1]) * k, by = c[i + 1][0] - p[0];
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      let t = L ? -(ax * dx + ay * dy) / L : 0; t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx, qy = ay + t * dy, d = Math.sqrt(qx * qx + qy * qy) * 111195;
      if (d < best.dist) best = {dist: d, along: cum[i] + t * (cum[i + 1] - cum[i]), i};
    }
  };
  const from = Math.max(0, (route.lastI || 0) - 400);
  scan(from, c.length - 1);
  if (best.dist > 80 && from > 0) scan(0, from);
  route.lastI = best.i;
  return best;
}

// point at a distance along a route
export function pointAt(route, d) {
  const c = route.coords, cum = route.cum;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid; else hi = mid; }
  const a = cum[lo], b = cum[hi], t = b > a ? Math.min(1, Math.max(0, (d - a) / (b - a))) : 0;
  return [c[lo][0] + (c[hi][0] - c[lo][0]) * t, c[lo][1] + (c[hi][1] - c[lo][1]) * t];
}

// keep a breadcrumb short enough to store: drop points closer than minM, cap the count
export function thin(points, minM = 15, max = 400) {
  if (points.length < 3) return points.slice();
  const out = [points[0]];
  for (const p of points) if (hav(out[out.length - 1], p) >= minM) out.push(p);
  const last = points[points.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  if (out.length <= max) return out;
  const step = out.length / max, res = [];
  for (let i = 0; i < max - 1; i++) res.push(out[Math.floor(i * step)]);
  res.push(last);
  return res;
}
