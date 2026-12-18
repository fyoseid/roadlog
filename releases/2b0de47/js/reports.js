// Hazard and police reports (Phase 3D, Claude). Stored on this phone only for now: the owner chose
// local-first until a shared backend is approved. The store API is shaped so a shared backend can
// replace `storage` later without changing callers.
//
// Rules (ROADMAP 3D acceptance):
// - every report expires (per-type lifetime); "Still there" extends it, "Not there" removes it after 2 votes
//   or immediately when it was your own report
// - same type within DEDUPE_M of an active report = a confirmation, not a second report
// - at most one new report every RATE_MS (avoids taps while driving)
// - reports are unverified and labelled so; nothing here encourages speeding
import {hav, snap} from './geo.js';

export const REPORT_TYPES = {
  police:     {label: 'Police',          ttlMin: 60,   icon: '👮'},
  crash:      {label: 'Crash',           ttlMin: 120,  icon: '💥'},
  hazard:     {label: 'Object on road',  ttlMin: 60,   icon: '⚠️'},
  stalled:    {label: 'Stalled vehicle', ttlMin: 60,   icon: '🚗'},
  roadwork:   {label: 'Road work',       ttlMin: 1440, icon: '🚧'},
  closure:    {label: 'Road closed',     ttlMin: 720,  icon: '⛔'},
  congestion: {label: 'Heavy traffic',   ttlMin: 30,   icon: '🐢'},
};
export const DEDUPE_M = 150, RATE_MS = 10000, MAX_REPORTS = 200, NOT_THERE_VOTES = 2;
const KEY = 'roadlog.reports.v1';

const validLL = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
const ttlMs = type => REPORT_TYPES[type].ttlMin * 60000;

export function createReports({storage = globalThis.localStorage, now = () => Date.now()} = {}) {
  let list = load(), lastAdd = -Infinity;
  function load() {
    try { const x = JSON.parse(storage?.getItem(KEY) || '[]'); return Array.isArray(x) ? x.filter(r => r && REPORT_TYPES[r.type] && validLL(r.lat, r.lon)) : []; }
    catch { return []; }
  }
  function save() { try { storage?.setItem(KEY, JSON.stringify(list)); } catch {} }
  // Re-read storage before each use so other tabs (and later a shared backend) stay in step.
  function prune() { list = load(); const t = now(); const n = list.length; list = list.filter(r => r.expiresAt > t); if (list.length !== n) save(); }
  const api = {
    active() { prune(); return list.map(r => ({...r})); },
    get(id) { prune(); const r = list.find(r => r.id === id); return r ? {...r} : null; },
    // returns {ok, report, merged} or {ok:false, code}
    add({type, lat, lon, heading = null}) {
      if (!REPORT_TYPES[type]) return {ok: false, code: 'bad_type'};
      if (!validLL(lat, lon)) return {ok: false, code: 'no_location'};
      const t = now();
      if (t - lastAdd < RATE_MS) return {ok: false, code: 'too_soon'};
      prune();
      const same = list.find(r => r.type === type && hav([r.lat, r.lon], [lat, lon]) <= DEDUPE_M);
      lastAdd = t;
      if (same) { same.confirmedAt = t; same.confirms = (same.confirms || 0) + 1; same.expiresAt = t + ttlMs(type); save(); return {ok: true, merged: true, report: {...same}}; }
      const r = {id: t.toString(36) + Math.random().toString(36).slice(2, 6), type, lat: +lat.toFixed(5), lon: +lon.toFixed(5),
        heading: Number.isFinite(heading) ? Math.round(heading) : null, createdAt: t, confirmedAt: t, expiresAt: t + ttlMs(type), confirms: 0, notThere: 0, mine: true};
      list.push(r);
      if (list.length > MAX_REPORTS) list = list.sort((a, b) => b.confirmedAt - a.confirmedAt).slice(0, MAX_REPORTS);
      save(); return {ok: true, merged: false, report: {...r}};
    },
    stillThere(id) { prune(); const r = list.find(r => r.id === id); if (!r) return null; const t = now(); r.confirmedAt = t; r.confirms++; r.notThere = 0; r.expiresAt = t + ttlMs(r.type); save(); return {...r}; },
    notThere(id) {
      prune(); const r = list.find(r => r.id === id); if (!r) return null;
      r.notThere = (r.notThere || 0) + 1;
      if (r.mine || r.notThere >= NOT_THERE_VOTES) list = list.filter(x => x !== r);
      save(); return {removed: !list.includes(r)};
    },
    clear() { list = []; save(); },
  };
  return api;
}

// Reports on the route ahead: within `nearM` of the route line, between alongM and alongM+maxM.
// Returns [{report, aheadM}] nearest first. Never mutates the route.
export function reportsAhead(route, alongM, reports, {maxM = 1600, nearM = 40} = {}) {
  if (!route?.coords?.length || !route?.cum?.length || !Number.isFinite(alongM)) return [];
  const probe = {coords: route.coords, cum: route.cum};
  const out = [];
  for (const r of reports || []) {
    probe.lastI = 0;
    const s = snap(probe, [r.lat, r.lon]);
    const ahead = s.along - alongM;
    if (s.dist <= nearM && ahead >= 0 && ahead <= maxM) out.push({report: r, aheadM: ahead});
  }
  return out.sort((a, b) => a.aheadM - b.aheadM);
}

export function ageText(r, t = Date.now()) {
  const m = Math.max(0, Math.round((t - (r.confirmedAt ?? r.createdAt)) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
