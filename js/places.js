// Saved and recently chosen destinations (local to this browser).
import {hav} from './geo.js';
const K_SAVED = 'roadlog.saved', K_RECENT = 'roadlog.recent';
const read = k => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const same = (a, b) => a.id && b.id ? a.id === b.id : hav([a.lat, a.lon], [b.lat, b.lon]) < 25;
const slim = p => ({id:p.id || '', name: p.name, originalName:p.originalName || p.name, sub: p.sub || '', hasStreet: p.hasStreet === true, lat: p.lat, lon: p.lon, category: p.category || ''});
export const saved = () => read(K_SAVED);
export const recent = () => read(K_RECENT);
export const findSaved = p => saved().find(s => same(s, p));
export const isSaved = p => !!findSaved(p);
export function saveNamed(p, name) {
  name = String(name || '').trim().slice(0, 80);
  if (!name || !Number.isFinite(p?.lat) || !Number.isFinite(p?.lon) || Math.abs(p.lat)>90 || Math.abs(p.lon)>180) return false;
  const old = findSaved(p);
  const list = saved().filter(r => !same(r,p));
  const address = old?.hasStreet && !p.hasStreet ? {sub:old.sub, hasStreet:true} : {};
  list.unshift({...slim(p), ...address, name, at: Date.now()});
  return write(K_SAVED, list.slice(0,50));
}
export function removeSaved(p) { return write(K_SAVED, saved().filter(r => !same(r,p))); }
export function toggleSaved(p) {
  return isSaved(p) ? (removeSaved(p), false) : saveNamed(p,p.name);
}
export function addRecent(p) {
  const list = recent().filter(r => !same(r, p));
  list.unshift({...slim(p), at: Date.now()});
  return write(K_RECENT, list.slice(0, 12));
}

// A resolved address should enrich the saved place without changing its custom name or recency.
export function updateSavedAddress(p, address) {
  if (!address) return false;
  const list = saved();
  const i = list.findIndex(s => same(s,p));
  if (i < 0) return false;
  list[i] = {...list[i], sub:address, hasStreet:true};
  return write(K_SAVED,list);
}
