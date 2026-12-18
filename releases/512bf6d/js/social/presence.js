// Testers map (Claude). Everyone who turns on "Share my location with testers" sees the others
// on the map. Off by default; nothing is sent until it is turned on, and turning it off removes you.
// The backend is pluggable: a same-device stand-in (other tabs/windows) and demo testers today;
// a real shared server (Supabase) plugs in once Fyodor approves the account.

export const PRESENCE = Object.freeze({sendEveryMs: 5000, staleMs: 120000});
export const PRESENCE_KEY = 'roadlog.presence.v1';

export function loadPresenceSettings(storage) {
  let s = {};
  try { s = JSON.parse(storage.getItem(PRESENCE_KEY)) || {}; } catch {}
  const id = typeof s.id === 'string' && s.id ? s.id : 'u' + Math.random().toString(36).slice(2, 10);
  return {id, name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 24) : 'Tester', share: s.share === true};
}
export function savePresenceSettings(s, storage) {
  try { storage.setItem(PRESENCE_KEY, JSON.stringify({id: s.id, name: s.name, share: !!s.share})); } catch {}
  return s;
}
// What gets shared: a rounded position (about 1 m), speed and heading. No trip history, no destination.
export function presenceRecord(me, fix, now) {
  if (![fix?.lat, fix?.lon].every(Number.isFinite)) return null;
  return {id: me.id, name: me.name, lat: Math.round(fix.lat * 1e5) / 1e5, lon: Math.round(fix.lon * 1e5) / 1e5,
    speedMs: Number.isFinite(fix.speed) && fix.speed >= 0 ? Math.round(fix.speed * 10) / 10 : null,
    heading: Number.isFinite(fix.heading) ? Math.round(fix.heading) : null, at: now};
}
// Others seen recently, newest first; never yourself.
export function freshOthers(records, myId, now, staleMs = PRESENCE.staleMs) {
  return Object.values(records || {}).filter(r => r && r.id !== myId && !r.gone && now - r.at <= staleMs &&
    [r.lat, r.lon].every(Number.isFinite)).sort((a, b) => b.at - a.at);
}
export function ageText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 15 ? 'now' : s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
}

// Same-device stand-in: shares between tabs/windows of this browser (BroadcastChannel).
export function localBackend({channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('roadlog-presence') : null} = {}) {
  const subs = new Set();
  if (channel) channel.onmessage = e => { for (const fn of subs) fn(e.data); };
  return {
    kind: 'local',
    publish(rec) { channel?.postMessage(rec); },
    leave(id) { channel?.postMessage({id, gone: true, at: Date.now()}); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}
// Demo testers that drive around a point, clearly named "Demo …", so the map can be tried alone.
export function demoTesters(center, n = 4, seed = 1) {
  let x = seed;
  const rnd = () => { x = (x * 16807) % 2147483647; return x / 2147483647; };
  return Array.from({length: n}, (_, i) => ({
    id: 'demo' + i, name: ['Demo Alex', 'Demo Sam', 'Demo Jordan', 'Demo Riley', 'Demo Casey'][i % 5],
    lat0: center[0] + (rnd() - .5) * .016, lon0: center[1] + (rnd() - .5) * .02,
    r: 150 + rnd() * 350, w: (rnd() < .5 ? -1 : 1) * (0.02 + rnd() * 0.04), ph: rnd() * Math.PI * 2,
  }));
}
export function demoPosition(d, tS) {
  const a = d.ph + d.w * tS, k = 111320 * Math.cos(d.lat0 * Math.PI / 180);
  const lat = d.lat0 + Math.sin(a) * d.r / 110540, lon = d.lon0 + Math.cos(a) * d.r / k;
  // direction of travel round the circle: north = d(lat)/dt, east = d(lon)/dt
  const heading = ((Math.atan2(-Math.sin(a) * d.w, Math.cos(a) * d.w) * 180 / Math.PI) + 360) % 360;
  return {id: d.id, name: d.name, lat, lon, speedMs: Math.abs(d.w) * d.r, heading: Math.round(heading), at: 0, demo: true};
}

// Ties it together: holds others, throttles what you send.
export function createPresence({backend, me, now = () => Date.now(), onChange = () => {}}) {
  const records = {};
  let lastSent = -Infinity, settings = {...me};
  const off = backend.subscribe(rec => {
    if (!rec?.id || rec.id === settings.id) return;
    if (rec.gone) delete records[rec.id]; else records[rec.id] = rec;
    onChange();
  });
  return {
    get settings() { return settings; },
    set(next) {
      const was = settings.share;
      settings = {...settings, ...next};
      if (was && !settings.share) backend.leave(settings.id);
      lastSent = -Infinity;
    },
    // call on every GPS fix; sends at most every PRESENCE.sendEveryMs while sharing
    fix(fix) {
      if (!settings.share) return false;
      const t = now();
      if (t - lastSent < PRESENCE.sendEveryMs) return false;
      const rec = presenceRecord(settings, fix, t);
      if (!rec) return false;
      backend.publish(rec); lastSent = t; return true;
    },
    put(rec) { records[rec.id] = rec; },
    others() { return freshOthers(records, settings.id, now()); },
    close() { off(); if (settings.share) backend.leave(settings.id); },
  };
}
