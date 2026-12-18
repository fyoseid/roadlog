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

// Route templates are local planning preferences, not trips or cached navigation.
// They retain ordered stops, a destination and optional avoid preferences, never the current GPS origin.
const K_ROUTES = 'roadlog.routes.v1';
export const normalizeAvoid = value => Array.isArray(value) ? ['motorway','toll','ferry'].filter(k=>value.includes(k)) : [];
export const templateAvoid = (template, fallback) => normalizeAvoid(Array.isArray(template?.avoid)?template.avoid:fallback);
const validPoint = p => Array.isArray(p) && p.length === 2 &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0])<=90 && Math.abs(p[1])<=180;
const validStops = s => Array.isArray(s) && s.length<=8 && s.every(validPoint);
const validDest = d => d && typeof d.name==='string' && d.name.trim() && validPoint([d.lat,d.lon]);
const validTemplate = r => r && typeof r.id==='string' && r.id && typeof r.name==='string' &&
  r.name.trim() && validDest(r.dest) && validStops(r.stops) && (r.roundTrip!==true || r.stops.length<8);
export const savedRoutes = () => read(K_ROUTES).filter(validTemplate);
export const getSavedRoute = id => savedRoutes().find(r=>r.id===id);
export function saveRoute({id=null,name,dest,stops,avoid,roundTrip=false}={}) {
  name=String(name??'').trim().slice(0,80);
  if(!name||!validDest(dest)||!validStops(stops)||(roundTrip===true&&stops.length>=8))return null;
  const list=savedRoutes();
  if(id && !list.some(r=>r.id===id))return null;
  if(!id && list.length>=50)return null;
  if(!id) {
    do {id=globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);}
    while(list.some(r=>r.id===id));
  }
  const entry={id,name,dest:slim(dest),stops:stops.map(p=>p.slice()),...(Array.isArray(avoid)?{avoid:normalizeAvoid(avoid)}:{}),...(roundTrip===true?{roundTrip:true}:{}),at:Date.now()};
  return write(K_ROUTES,[entry,...list.filter(r=>r.id!==id)])?entry:null;
}
export function removeSavedRoute(id) {
  const list=savedRoutes();
  return list.some(r=>r.id===id)&&write(K_ROUTES,list.filter(r=>r.id!==id));
}
