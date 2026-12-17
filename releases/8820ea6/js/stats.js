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
  const list = trips.filter(t => near(t, lat, lon)).sort((a, b) => b.arrivedAt - a.arrivedAt);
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
