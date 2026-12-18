// Saved and recently chosen destinations (local to this browser).
import {hav} from './geo.js';
const K_SAVED = 'roadlog.saved', K_RECENT = 'roadlog.recent';
// Keep unreadable storage distinct from an empty list: a failed read must
// never be followed by a successful write that erases the previous records.
const readForWrite = k => { try { const raw=localStorage.getItem(k);const v=raw==null?[]:JSON.parse(raw);return Array.isArray(v)?v:null; } catch { return null; } };
const read = k => readForWrite(k) ?? [];
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const validLocation = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;
const validPlace = p => validLocation(p) && typeof p.name==='string' && !!p.name.trim();
// Two distinct identified places can be next door. A dropped pin without an
// ID retains the existing 25 m match rule. Use this same rule in the UI.
export const samePlace = (a,b) => validLocation(a)&&validLocation(b) &&
  (a.id&&b.id ? a.id===b.id : hav([a.lat,a.lon],[b.lat,b.lon])<25);
const knownStreet = p => p?.hasStreet===true && typeof p.sub==='string' && !!p.sub.trim();
const slim = p => ({id:p.id || '', name: p.name, originalName:p.originalName || p.name, sub: p.sub || '', hasStreet: knownStreet(p), lat: p.lat, lon: p.lon, category: p.category || ''});
export const saved = () => read(K_SAVED).filter(validPlace);
export const recent = () => read(K_RECENT).filter(validPlace);
// Prefer a provider identity, then an anonymous pin. Never collapse multiple
// nearby identified locations into one ambiguous dropped-pin match.
function savedIndex(list,p) {
  const candidates=list.map((r,i)=>({r,i})).filter(({r})=>validPlace(r)&&samePlace(r,p));
  const exact=p?.id&&candidates.find(({r})=>r.id===p.id);
  if(exact)return exact.i;
  const pins=candidates.filter(({r})=>!r.id).sort((a,b)=>hav([a.r.lat,a.r.lon],[p.lat,p.lon])-hav([b.r.lat,b.r.lon],[p.lat,p.lon]));
  return pins[0]?.i ?? (candidates.length===1?candidates[0].i:-1);
}
export const findSaved = p => {const list=saved();return list[savedIndex(list,p)];};
export const isSaved = p => !!findSaved(p);
export const withSavedAddress = (p,old) => !knownStreet(p)&&knownStreet(old) ? {...p,sub:old.sub,hasStreet:true} : {...p,hasStreet:knownStreet(p)};
export function saveNamed(p, name) {
  name = String(name || '').trim().slice(0, 80);
  if (!name || !validLocation(p)) return false;
  const all=readForWrite(K_SAVED);
  if(!all)return false;
  const index=savedIndex(all,p),old=all[index];
  // Don't silently evict another saved place. Existing entries can still be renamed.
  if(!old&&all.length>=50)return false;
  const list=all.filter((_,i)=>i!==index);
  list.unshift({...slim(withSavedAddress(p,old)), id:p.id||old?.id||'', originalName:p.originalName||old?.originalName||p.name||name, name, at: Date.now()});
  return write(K_SAVED,list);
}
export function removeSaved(p) {
  const all=readForWrite(K_SAVED);
  if(!all)return false;
  const index=savedIndex(all,p);if(index<0)return false;
  return write(K_SAVED,all.filter((_,i)=>i!==index));
}
export function toggleSaved(p) {
  return isSaved(p) ? (removeSaved(p), false) : saveNamed(p,p.name);
}
export function addRecent(p) {
  if(!validPlace(p))return false;
  const all=readForWrite(K_RECENT);
  if(!all)return false;
  const list=all.filter(r=>validPlace(r)&&!samePlace(r,p));
  list.unshift({...slim(p), at: Date.now()});
  return write(K_RECENT,list.slice(0,12));
}

// A resolved address should enrich the saved place without changing its custom name or recency.
export function updateSavedAddress(p,address) {
  if(typeof address!=='string'||!address.trim())return false;
  const list=readForWrite(K_SAVED);
  if(!list)return false;
  const i=savedIndex(list,p);
  if(i<0)return false;
  list[i]={...list[i],sub:address.trim(),hasStreet:true};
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
