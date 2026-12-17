// Destination intelligence and lifetime dashboard. Pure functions over trip records.
import {STATS} from './config.js';
import {hav} from './geo.js';
import {tripDuration} from './store.js';

const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const nums = a => a.filter(v => v != null && isFinite(v));

export const near = (t, lat, lon) => hav([lat, lon], [t.dest.lat, t.dest.lon]) < STATS.sameDestinationM;

// part of the day a trip left in; used for "at this time of day" comparisons
export const daypart = h => h < 5 ? 'night' : h < 11 ? 'morning' : h < 16 ? 'midday' : h < 20 ? 'evening' : 'night';
export const isWeekend = dow => dow === 0 || dow === 6;

export function destinationStats(trips, lat, lon) {
  const list = trips.filter(t => !t.roundTrip && near(t, lat, lon)).sort((a, b) => b.arrivedAt - a.arrivedAt);
  if (!list.length) return null;
  const durs = nums(list.map(tripDuration));
  const fastest = list.reduce((a, b) => (tripDuration(b) ?? Infinity) < (tripDuration(a) ?? Infinity) ? b : a);
  return {
    visits: list.length,
    list,
    last: list[0],
    lastS: tripDuration(list[0]),
    avgS: avg(durs),
    fastest,
    fastestS: tripDuration(fastest),
    avgSpeedMs: avg(nums(list.map(t => t.avgSpeedMs))),
    movingAvgMs: avg(nums(list.map(t => t.movingAvgMs))),
    maxSpeedMs: Math.max(0, ...nums(list.map(t => t.maxSpeedMs))),
    lastAt: list[0].arrivedAt,
  };
}

// Only answers when there is enough history in the same daypart and day type.
export function timePattern(stats, when = new Date()) {
  if (!stats) return null;
  const part = daypart(when.getHours()), wk = isWeekend(when.getDay());
  const match = stats.list.filter(t => t.departHour != null && daypart(t.departHour) === part && isWeekend(t.departDow) === wk);
  if (match.length < STATS.minTripsForPattern) return null;
  return {part, weekend: wk, n: match.length, avgS: avg(nums(match.map(tripDuration)))};
}

export function lifetime(trips, now = Date.now()) {
  if (!trips.length) return null;
  const sum = f => trips.reduce((a, t) => a + (f(t) || 0), 0);
  const distance = sum(t => t.distanceM), time = sum(tripDuration);
  const movingList = trips.filter(t => t.movingS);
  const moving = movingList.reduce((a, t) => a + t.movingS, 0), movingDist = movingList.reduce((a, t) => a + t.distanceM, 0);
  const by = (f, cmp) => trips.reduce((a, b) => (f(b) != null && (a == null || cmp(f(b), f(a)))) ? b : a, null);
  const groups = [];
  for (const t of trips) { let g = groups.find(g => near(g.trips[0], t.dest.lat, t.dest.lon)); if (!g) groups.push(g = {dest: t.dest, trips: []}); g.trips.push(t); }
  groups.sort((a, b) => b.trips.length - a.trips.length);
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const weekStart = new Date(start); weekStart.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
  const monthStart = new Date(start.getFullYear(), start.getMonth(), 1);
  const period = from => { const l = trips.filter(t => t.departedAt >= +from); return {trips: l.length, distanceM: l.reduce((a, t) => a + (t.distanceM || 0), 0), timeS: l.reduce((a, t) => a + (tripDuration(t) || 0), 0)}; };
  return {
    trips: trips.length,
    distanceM: distance,
    timeS: time,
    avgSpeedMs: time > 0 ? distance / time : null,
    movingAvgMs: moving > 0 ? movingDist / moving : null,
    topSpeed: by(t => t.maxSpeedMs, (a, b) => a > b),
    quickest: by(t => t.distanceM > 400 ? t.avgSpeedMs : null, (a, b) => a > b), // highest average speed
    longest: by(t => t.distanceM, (a, b) => a > b),
    mostVisited: groups[0],
    week: period(weekStart),
    month: period(monthStart),
    groups,
  };
}

// How long this trip usually takes *you*, from your own real trips to the same destination.
// Prefers trips at the same part of the day and day type; falls back to all trips there.
// Returns null with fewer than STATS.minTripsForPattern trips. Uses the median (robust to one bad trip)
// and the middle half of your trips as the range. confidence: low (3-4 trips), medium (5-9), high (10+).
// vsRouteS: how much longer (+) or shorter (-) you usually take than the route's own estimate.
export function predictTrip(trips, lat, lon, when = new Date(), routeS = null) {
  const all = trips.filter(t => !t.roundTrip && near(t, lat, lon) && Number.isFinite(tripDuration(t)) && tripDuration(t) > 0);
  const part = daypart(when.getHours()), wk = isWeekend(when.getDay());
  const sameTime = all.filter(t => t.departHour != null && daypart(t.departHour) === part && isWeekend(t.departDow) === wk);
  const min = STATS.minTripsForPattern;
  const use = sameTime.length >= min ? sameTime : all;
  if (use.length < min) return null;
  const d = use.map(tripDuration).sort((a, b) => a - b);
  const q = p => { const i = (d.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return d[lo] + (d[hi] - d[lo]) * (i - lo); };
  const medianS = q(0.5);
  return {
    n: use.length, scope: use === sameTime ? 'same_time' : 'all', part, weekend: wk,
    medianS: Math.round(medianS), lowS: Math.round(q(0.25)), highS: Math.round(q(0.75)),
    confidence: use.length >= 10 ? 'high' : use.length >= 5 ? 'medium' : 'low',
    vsRouteS: Number.isFinite(routeS) ? Math.round(medianS - routeS) : null,
  };
}
