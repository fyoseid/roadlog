// Trip storage. Today: this browser's localStorage. The record shape matches
// docs/ARCHITECTURE.md so it can move to Supabase/Postgres or a Swift struct unchanged.
const KEY_V1 = 'roadlog.trips.v1';
const KEY = 'roadlog.trips.v2';

let cache = null;

// The one number to compare trips by: real trips use clock time, demo trips their simulated time
export const tripDuration = t => t.kind === 'demo' ? t.simulatedS : t.elapsedS;

export function migrateV1(old) {
  return old.map(o => {
    const demo = !!o.demo;
    return {
      v: 2, id: 'v1-' + o.id, kind: demo ? 'demo' : 'real', migrated: true,
      origin: null,
      dest: {name: o.destName, sub: o.destSub, lat: o.lat, lon: o.lon},
      departedAt: o.startedAt, arrivedAt: o.endedAt,
      // v1 demo trips stored simulated seconds as durationS, and real trips stored clock seconds
      elapsedS: demo ? null : o.durationS,
      simulatedS: demo ? o.durationS : null,
      movingS: null,
      estimatedS: o.plannedS ?? null,
      etaDiffS: o.plannedS != null ? o.durationS - o.plannedS : null,
      distanceM: o.distanceM, plannedDistanceM: null,
      avgSpeedMs: o.avgSpeedMs, movingAvgMs: null, maxSpeedMs: o.topSpeedMs,
      path: null, quality: null,
      departHour: new Date(o.startedAt).getHours(), departDow: new Date(o.startedAt).getDay(),
    };
  });
}

export function load() {
  if (cache) return cache;
  cache = [];
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) cache = JSON.parse(raw);
    else {
      const v1 = JSON.parse(localStorage.getItem(KEY_V1) || '[]');
      if (Array.isArray(v1) && v1.length) { cache = migrateV1(v1); save(); } // v1 left in place as a backup
    }
    if (!Array.isArray(cache)) cache = [];
  } catch (e) { cache = []; }
  return cache;
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(cache)); return true; } catch (e) { return false; }
}

export function add(trip) { load().push(trip); return save(); }
export function remove(id) { cache = load().filter(t => t.id !== id); return save(); }
export function byKind(kind) { return load().filter(t => t.kind === kind); }
export function get(id) { return load().find(t => t.id === id); }

// for tests
export function _reset(list) { cache = list; }
