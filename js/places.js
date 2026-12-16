// Saved and recently chosen destinations (this browser only).
import {hav} from './geo.js';
const K_SAVED = 'roadlog.saved', K_RECENT = 'roadlog.recent';
const read = k => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const same = (a, b) => hav([a.lat, a.lon], [b.lat, b.lon]) < 60;
const slim = p => ({name: p.name, sub: p.sub || '', lat: p.lat, lon: p.lon, category: p.category || ''});

export const saved = () => read(K_SAVED);
export const recent = () => read(K_RECENT);
export const isSaved = p => saved().some(s => same(s, p));
export function toggleSaved(p) {
  const list = saved(), i = list.findIndex(s => same(s, p));
  if (i >= 0) list.splice(i, 1); else list.unshift({...slim(p), at: Date.now()});
  write(K_SAVED, list.slice(0, 50));
  return i < 0;
}
export function addRecent(p) {
  const list = recent().filter(r => !same(r, p));
  list.unshift({...slim(p), at: Date.now()});
  write(K_RECENT, list.slice(0, 12));
}
