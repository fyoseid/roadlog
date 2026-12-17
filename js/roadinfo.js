// Optional OpenStreetMap context. Missing, conflicting, conditional or stale data
// is never guessed. Mapped signals/stop signs are landmarks, not instructions.
import {SERVICES} from './config.js';
import {hav, bearing} from './geo.js';
import {matchPosition} from './nav/matching.js';

export function parseSpeedLimit(value) {
  const m = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kph)?$/i);
  if (!m || +m[1] <= 0) return null;
  const mph = m[2]?.toLowerCase() === 'mph' ? +m[1] : +m[1] / 1.609344;
  return mph <= 100 ? Math.round(mph) : null;
}
const delta = (a,b) => Math.abs(((a-b+540)%360)-180);
// Time-based limits (school zones etc.): OSM maxspeed:conditional = "20 mph @ (Mo-Fr 07:00-08:30,14:30-16:00)".
// Only day/time conditions are understood; anything else ("wet", "when children are present")
// makes the limit unknown rather than a guess. Returns {limit} when a clause applies now,
// {limit: undefined} when none applies, or null when the value can't be evaluated.
const DAYS = ['Su','Mo','Tu','We','Th','Fr','Sa'];
function splitTop(v, sep) {
  const out = []; let depth = 0, cur = '';
  for (const c of v) { if (c === '(') depth++; if (c === ')') depth--; if (c === sep && depth === 0) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out.map(x => x.trim()).filter(Boolean);
}
function dayMatches(spec, day) {
  return spec.split(',').some(part => {
    const [a, b] = part.split('-').map(x => DAYS.indexOf(x.trim()));
    if (a < 0 || (b !== undefined && b < 0)) throw 0;
    if (b === undefined) return day === a;
    return a <= b ? day >= a && day <= b : day >= a || day <= b;
  });
}
function timeMatches(spec, mins) {
  return spec.split(',').some(r => {
    const m = r.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/); if (!m) throw 0;
    const from = +m[1] * 60 + +m[2], to = +m[3] * 60 + +m[4];
    return from <= to ? mins >= from && mins < to : mins >= from || mins < to;
  });
}
function conditionApplies(cond, date) {
  // rules inside the parentheses may be separated by ';' (any rule applying is enough)
  return cond.split(';').map(x => x.trim()).filter(Boolean).some(rule => {
    const m = rule.match(/^((?:[A-Z][a-z](?:-[A-Z][a-z])?)(?:,[A-Z][a-z](?:-[A-Z][a-z])?)*)?\s*([\d:,\- ]+)?$/);
    if (!m || (!m[1] && !m[2])) throw 0;
    const dayOk = m[1] ? dayMatches(m[1], date.getDay()) : true;
    const timeOk = m[2] ? timeMatches(m[2].replace(/\s+/g, ''), date.getHours() * 60 + date.getMinutes()) : true;
    return dayOk && timeOk;
  });
}
export function conditionalLimit(value, date) {
  if (!(date instanceof Date) || isNaN(date)) return null;
  try {
    for (const clause of splitTop(String(value ?? ''), ';')) {
      const m = clause.match(/^(.+?)\s*@\s*\((.+)\)$/) || clause.match(/^(.+?)\s*@\s*([^()]+)$/);
      if (!m) return null;
      const limit = parseSpeedLimit(m[1]);
      if (limit === null) return null;
      if (conditionApplies(m[2], date)) return {limit};
    }
    return {limit: undefined};
  } catch { return null; }
}
function roadLimit(tags, heading, direction, date) {
  const condKeys = Object.keys(tags).filter(k => k.startsWith('maxspeed') && k.includes('conditional'));
  if (condKeys.some(k => k !== 'maxspeed:conditional')) return null;      // directional conditions: unknown
  let base;
  if (tags['maxspeed:forward'] || tags['maxspeed:backward']) {
    if (!Number.isFinite(heading)) return null;
    const d = delta(heading,direction);
    if (d>45 && d<135) return null;
    base = parseSpeedLimit(tags[d<=45?'maxspeed:forward':'maxspeed:backward'] || tags.maxspeed);
  } else base = parseSpeedLimit(tags.maxspeed);
  if (!condKeys.length) return base;
  const c = conditionalLimit(tags['maxspeed:conditional'], date);
  if (!c) return null;
  return c.limit !== undefined ? c.limit : base;
}
const valid = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=90 && Math.abs(p[1])<=180;
// level_crossing = road/railway crossing (OSM railway=level_crossing); applies in both directions
export const SIGN_TYPES = ['stop', 'traffic_signals', 'give_way', 'level_crossing'];
// OSM direction for a sign node: 'forward' / 'backward' relative to the way it sits on, 'both', or null (unknown)
function signDir(tags) {
  const v = String(tags['traffic_signals:direction'] ?? tags.direction ?? '').trim().toLowerCase();
  return v === 'forward' || v === 'backward' || v === 'both' ? v : null;
}
export function parseRoadInfo(data) {
  const roads=[], signs=[];
  for (const e of Array.isArray(data?.elements)? data.elements:[]) {
    if (e.type==='way' && Array.isArray(e.geometry)) {
      const geometry=e.geometry.map(p=>[p.lat,p.lon]);
      if (geometry.length>=2 && geometry.every(valid)) {
        // bounding box for a cheap distance pre-check in limitAt
        let s=90,w=180,n=-90,ea=-180; for (const [la,lo] of geometry) { s=Math.min(s,la); n=Math.max(n,la); w=Math.min(w,lo); ea=Math.max(ea,lo); }
        const nodes=Array.isArray(e.nodes)&&e.nodes.length===geometry.length?e.nodes:null;
        roads.push({id:e.id,geometry,tags:e.tags||{},bbox:[s,w,n,ea],...(nodes?{nodes}:{})});
      }
    } else if (e.type==='node' && SIGN_TYPES.includes(e.tags?.highway) && valid([e.lat,e.lon])) {
      signs.push({id:e.id,lat:e.lat,lon:e.lon,type:e.tags.highway,dir:signDir(e.tags),allWay:e.tags.stop==='all'});
    } else if (e.type==='node' && e.tags?.railway==='level_crossing' && valid([e.lat,e.lon])) {
      // crossing.barrier / crossing:barrier say whether there are gates; 'no' or missing = no gates mapped
      const barrier=e.tags['crossing:barrier'] ?? e.tags['crossing.barrier'];
      signs.push({id:e.id,lat:e.lat,lon:e.lon,type:'level_crossing',dir:'both',allWay:false,gates:barrier&&barrier!=='no'?true:barrier==='no'?false:null});
    }
  }
  // Where a sign sits on a mapped way, record that way's direction of travel at the sign,
  // so a 'forward'/'backward' sign can be checked against the route direction later.
  const byId=new Map(signs.map(g=>[g.id,g]));
  for (const r of roads) if (r.nodes) r.nodes.forEach((id,i)=>{
    const g=byId.get(id); if (!g) return;
    const a=r.geometry[Math.max(0,i-1)], b=r.geometry[Math.min(r.geometry.length-1,i+1)];
    if (a[0]===b[0]&&a[1]===b[1]) return;
    (g.ways ||= []).push({id:r.id,bearing:bearing(a,b),oneway:r.tags.oneway==='yes'?1:r.tags.oneway==='-1'?-1:0});
  });
  return {roads,signs};
}
// Mapped signs that apply to a route, in route order. Pure: no network, no DOM.
// A sign is kept only when it is close to the route line, sits on a way that runs along the
// route (not a cross street), and its mapped direction (if any) matches the direction of travel.
// Each result: {id, type, lat, lon, atM, direction: 'matches'|'unknown', allWay}.
// Use createSignTracker(route).ahead(alongM, signs) during a drive; it caches each sign's position.
export function signsOnRoute(route, signs, {maxOffM=12} = {}) {
  const out=[];
  for (const g of Array.isArray(signs)?signs:[]) {
    const p=placeSign(route,g,maxOffM); if (p) out.push(p);
  }
  return mergeNearby(out.sort((a,b)=>a.atM-b.atM));
}
// a junction is often mapped with one signal node per approach; report one sign per type per 30 m
const MERGE_M = 30;
function mergeNearby(sorted) {
  const out=[];
  for (const g of sorted) {
    const prev=out.findLast(o=>o.type===g.type);
    if (prev && g.atM-prev.atM<=MERGE_M) { if (g.direction==='matches') prev.direction='matches'; continue; }
    out.push({...g});
  }
  return out;
}
function placeSign(route,g,maxOffM) {
  if (!g || !valid([g.lat,g.lon]) || !SIGN_TYPES.includes(g.type)) return null;
  let m; try { m=matchPosition(route,[g.lat,g.lon]); } catch { return null; }
  if (!m || !(m.distanceM<=maxOffM)) return null;
  // a two-way road runs along the route in either orientation; a one-way road only in our direction
  // (so the opposite carriageway of a divided road is not ours)
  const along=w=>{
    if (w.oneway) return delta(w.oneway>0?w.bearing:(w.bearing+180)%360,m.bearing)<=35;
    const d=delta(w.bearing,m.bearing); return Math.min(d,180-d)<=35;
  };
  const ways=g.ways||[];
  let direction='unknown';
  if (ways.length) {
    const mine=ways.filter(along);
    if (!mine.length) return null;                       // on a cross street: applies to other traffic
    if (g.dir==='forward'||g.dir==='backward') {
      const w=mine[0], applies=g.dir==='forward'?w.bearing:(w.bearing+180)%360;
      if (delta(applies,m.bearing)>60) return null;      // faces the other direction of travel
      direction='matches';
    } else if (g.dir==='both' || mine.some(w=>w.oneway)) direction='matches';
  } else if (m.distanceM>Math.min(8,maxOffM)) return null;   // not on a known way: only right on the line
  return {id:g.id,type:g.type,lat:g.lat,lon:g.lon,atM:m.alongM,direction,allWay:!!g.allWay,...(g.type==='level_crossing'?{gates:g.gates??null}:{})};
}
export function createSignTracker(route, {maxOffM=12} = {}) {
  const cache=new Map();       // sign id -> placed sign or null
  return {
    // signs between alongM-behindM and alongM+aheadM, nearest first, with distM from the car
    ahead(alongM, signs, {aheadM=800, behindM=5} = {}) {
      if (!Number.isFinite(alongM)) return [];
      const res=[];
      for (const g of Array.isArray(signs)?signs:[]) {
        if (!cache.has(g.id)) cache.set(g.id, placeSign(route,g,maxOffM));
        const p=cache.get(g.id);
        if (p && p.atM>=alongM-behindM && p.atM<=alongM+aheadM) res.push({...p,distM:Math.max(0,p.atM-alongM)});
      }
      return mergeNearby(res.sort((a,b)=>a.atM-b.atM));
    },
    get size() { return cache.size; },
  };
}
// metres outside a road's bounding box (0 inside); roads without a box are always checked
function bboxGapM(road,p) {
  if (!road.bbox) return 0;
  const [s,w,n,e]=road.bbox, k=Math.cos(p[0]*Math.PI/180)*111195;
  const dy=p[0]<s?(s-p[0])*111195:p[0]>n?(p[0]-n)*111195:0;
  const dx=p[1]<w?(w-p[1])*k:p[1]>e?(p[1]-e)*k:0;
  return Math.hypot(dx,dy);
}
export function limitAt(info, fix, routeState) {
  if (!info || !fix || !valid([fix.lat,fix.lon]) || !Number.isFinite(fix.acc) || fix.acc<0 || fix.acc>18 || routeState!=='on_route') return null;
  const heading=Number.isFinite(fix.heading)&&fix.speed>=2 ? fix.heading:null;
  const p=[fix.lat,fix.lon];
  const candidates=info.roads.filter(road=>bboxGapM(road,p)<=40).map(road=>{
    const m=matchPosition(road,p);
    const d=heading===null?0:delta(heading,m.bearing);
    // Both directions are valid unless the way is explicitly one-way.
    const oneway=road.tags.oneway;
    const wrong=oneway==='yes'&&d>85 || oneway==='-1'&&d<95;
    const aligned=Math.min(d,180-d)<=50;
    return {distance:m.distanceM,limit:roadLimit(road.tags,heading,m.bearing,Number.isFinite(fix.t)?new Date(fix.t):null),wrong:heading!==null&&wrong,aligned};
  }).filter(c=>!c.wrong&&c.aligned).sort((a,b)=>a.distance-b.distance);
  const best=candidates[0];
  if (!best || best.distance>Math.min(15,fix.acc+5) || best.limit===null) return null;
  // Another plausible parallel road, including one without a tagged limit,
  // makes the legal limit ambiguous. Prefer unknown over a false number.
  const nearby=candidates.filter(c=>c.distance<=best.distance+Math.max(4,fix.acc));
  return nearby.every(c=>c.limit===best.limit)?best.limit:null;
}
// Road data cache. Speed limits and signs don't change during a drive, so data is kept per
// map tile (about 1.1 km x 0.85 km) for TILE_TTL_MS and reused when you pass the same area again.
// One request at a time; the tile ahead of the car (or along the route) is fetched before you reach
// it; failures back off (30 s, 60 s, 2 min, up to 5 min) and rotate through the Overpass servers.
// MIN_ANY_GAP_MS / MAX_PER_MIN bound ALL requests (also 'missing tiles around the car' after jumps or fast tile crossings)
export const MIN_ANY_GAP_MS = 4000, MAX_PER_MIN = 6;
export const MIN_GAP_MS = 15000, TILE_DEG = 0.01, TILE_TTL_MS = 30 * 60000, MAX_TILES = 24;
export const tileKey = (lat, lon) => `${Math.floor(lat / TILE_DEG)}:${Math.floor(lon / TILE_DEG)}`;
const tileBox = key => { const [a, b] = key.split(':').map(Number); return [a * TILE_DEG, b * TILE_DEG, (a + 1) * TILE_DEG, (b + 1) * TILE_DEG]; };
// the tiles a point needs: its own, plus neighbours when it is within edgeM of a tile edge
function tilesAround(lat, lon, edgeM = 120) {
  const dLat = edgeM / 111195, dLon = edgeM / (111195 * Math.cos(lat * Math.PI / 180));
  const keys = new Set();
  for (const a of [-dLat, 0, dLat]) for (const b of [-dLon, 0, dLon]) keys.add(tileKey(lat + a, lon + b));
  return [...keys];
}
const ROAD_TYPES = 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
export function tileQuery(keys) {
  keys = [].concat(keys);
  let s = 90, w = 180, n = -90, e = -180;
  for (const k of keys) { const b = tileBox(k); s = Math.min(s, b[0]); w = Math.min(w, b[1]); n = Math.max(n, b[2]); e = Math.max(e, b[3]); }
  const pad = 0.0005, box = `(${(s - pad).toFixed(5)},${(w - pad).toFixed(5)},${(n + pad).toFixed(5)},${(e + pad).toFixed(5)})`;
  return `[out:json][timeout:15];(way["highway"~"^(${ROAD_TYPES})$"]${box};node["highway"~"^(traffic_signals|stop|give_way)$"]${box};node["railway"="level_crossing"]${box};);out geom;`;
}

// Nearest mapped road for a fix, for showing the car on the road when it is off the route.
// Same safety rules as limitAt: good accuracy, heading-aligned, right direction on one-way roads,
// and no other plausible road nearby (parallel roads -> null rather than a wrong road).
// Returns {point:[lat,lon], roadId, distanceM} or null.
export function snapToRoad(info, fix) {
  if (!info || !fix || !valid([fix.lat,fix.lon]) || !Number.isFinite(fix.acc) || fix.acc<0 || fix.acc>25) return null;
  const heading=Number.isFinite(fix.heading)&&fix.speed>=2 ? fix.heading:null;
  const p=[fix.lat,fix.lon], maxM=Math.min(20,fix.acc+8);
  const c=info.roads.filter(road=>bboxGapM(road,p)<=maxM).map(road=>{
    const m=matchPosition(road,p,heading===null?{}:{heading});
    const d=heading===null?0:delta(heading,m.bearing), o=road.tags.oneway;
    const ok=heading===null || (Math.min(d,180-d)<=40 && !(o==='yes'&&d>90) && !(o==='-1'&&d<90));
    return ok && m.snapped ? {point:m.snapped,roadId:road.id,distanceM:m.distanceM}:null;
  }).filter(Boolean).sort((a,b)=>a.distanceM-b.distanceM);
  const best=c[0];
  if (!best || best.distanceM>maxM) return null;
  if (c.some(x=>x.roadId!==best.roadId && x.distanceM<=best.distanceM+Math.max(5,fix.acc*0.5) && hav(x.point,best.point)>3)) return null;
  return best;
}
// Retry-After is either seconds or an HTTP date; capped at 15 min so a bad header can't disable road data for the drive
export function retryAfterMs(value, nowMs = Date.now()) {
  const v = String(value ?? '').trim(); if (!v) return 0;
  const ms = /^\d+(\.\d+)?$/.test(v) ? +v * 1000 : Date.parse(v) - nowMs;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 15 * 60000) : 0;
}
// the map layer only knows stop signs and signals; yields are available through signsNear/createSignTracker
const mapped = g => g.type === 'stop' || g.type === 'traffic_signals';
export function createRoadInfo({fetcher = fetch, now = Date.now, onUpdate = () => {}, endpoints = SERVICES.overpass, ttlMs = TILE_TTL_MS, maxTiles = MAX_TILES} = {}) {
  const tiles = new Map();            // key -> {data, at, used}
  const recent = [];                 // request times in the last minute
  let ctl = null, lastRequestAt = -Infinity, generation = 0, failures = 0, retryAt = -Infinity, server = endpoints.length > 1 ? 1 : 0, requests = 0;
  const fresh = key => { const t = tiles.get(key); return t && now() - t.at < ttlMs ? t : null; };
  function current(fix, state) {
    if (!fix || !valid([fix.lat, fix.lon])) return {limit: null, signs: []};
    const need = tilesAround(fix.lat, fix.lon), have = need.map(fresh);
    // a limit near a tile edge needs every tile around it; without them it would be a guess
    if (have.some(t => !t)) return {limit: null, signs: have.filter(Boolean).flatMap(t => t.data.signs).filter(mapped)};
    const seen = new Set(), roads = [], signs = [];
    for (const t of have) {
      t.used = now();
      for (const r of t.data.roads) if (!seen.has('w' + r.id)) { seen.add('w' + r.id); roads.push(r); }
      for (const g of t.data.signs) if (!seen.has('n' + g.id)) { seen.add('n' + g.id); signs.push(g); }
    }
    return {limit: limitAt({roads, signs}, fix, state), signs: signs.filter(mapped)};
  }
  // every cached sign (stop, signal, yield) in the tiles around a point, for createSignTracker
  function signsNear(lat, lon, radiusM = 1000) {
    if (!valid([lat, lon])) return [];
    const seen = new Set(), out = [];
    for (const k of tilesAround(lat, lon, radiusM)) {
      const t = fresh(k); if (!t) continue;
      for (const g of t.data.signs) if (!seen.has(g.id)) { seen.add(g.id); out.push(g); }
    }
    return out;
  }
  // snapToRoad with the cached tiles around the fix (null until they are all loaded)
  function snap(fix) {
    if (!fix || !valid([fix.lat, fix.lon])) return null;
    const have = tilesAround(fix.lat, fix.lon).map(fresh);
    if (have.some(t => !t)) return null;
    const seen = new Set(), roads = [];
    for (const t of have) for (const r of t.data.roads) if (!seen.has(r.id)) { seen.add(r.id); roads.push(r); }
    return snapToRoad({roads}, fix);
  }
  // how trustworthy road data is at a point: 'ready' (all tiles fresh), 'partial', 'loading',
  // 'retrying' (after a failure) or 'none'; ageMs is the oldest tile in use
  function dataStatus(fix) {
    if (!fix || !valid([fix.lat, fix.lon])) return {state: 'none', ageMs: null};
    const have = tilesAround(fix.lat, fix.lon).map(fresh), got = have.filter(Boolean);
    const ageMs = got.length ? Math.max(...got.map(t => now() - t.at)) : null;
    if (got.length === have.length) return {state: 'ready', ageMs};
    const state = now() < retryAt ? 'retrying' : ctl ? 'loading' : got.length ? 'partial' : 'none';
    return {state, ageMs};
  }
  // what to fetch next: every missing tile around the car in one request; otherwise one tile ahead
  // (route if given, else heading), at most one look-ahead request per MIN_GAP_MS
  function wanted(fix, ahead) {
    const around = tilesAround(fix.lat, fix.lon).filter(k => !fresh(k));
    if (around.length) return around;
    if (now() - lastRequestAt < MIN_GAP_MS) return null;
    const order = [];
    const pts = Array.isArray(ahead?.points) ? ahead.points : [];
    if (!pts.length && Number.isFinite(fix.heading) && fix.speed >= 3) {
      const r = fix.heading * Math.PI / 180, k = Math.cos(fix.lat * Math.PI / 180);
      for (const m of [400, 900]) pts.push([fix.lat + Math.cos(r) * m / 111195, fix.lon + Math.sin(r) * m / (111195 * k)]);
    }
    for (const p of pts) if (valid(p)) order.push(tileKey(p[0], p[1]));
    const k = order.find(k => !fresh(k));
    return k ? [k] : null;
  }
  async function fetchTiles(keys) {
    const ticket = generation, request = (ctl = new AbortController());
    const timer = setTimeout(() => request.abort(), 20000);
    const url = endpoints[server % endpoints.length];
    requests++; lastRequestAt = now(); recent.push(lastRequestAt);
    try {
      const response = await fetcher(url, {method: 'POST', body: 'data=' + encodeURIComponent(tileQuery(keys)), headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: request.signal});
      if (!response.ok) {
        throw Object.assign(new Error('Road data unavailable ' + response.status), {retryMs: retryAfterMs(response.headers?.get?.('Retry-After'), now())});
      }
      const parsed = parseRoadInfo(await response.json());
      if (ticket !== generation || request.signal.aborted) return;
      for (const key of keys) tiles.set(key, {data: parsed, at: now(), used: now()});
      while (tiles.size > maxTiles) {             // forget the least recently used tile
        let old = null; for (const [k, t] of tiles) if (!old || t.used < tiles.get(old).used) old = k;
        tiles.delete(old);
      }
      failures = 0; retryAt = -Infinity;
      onUpdate();
    } catch (e) {
      if (ticket !== generation) return;
      failures++; server++;                         // next try goes to the other server
      retryAt = now() + Math.max(e?.retryMs || 0, Math.min(300000, 30000 * 2 ** (failures - 1)));
    } finally { clearTimeout(timer); if (ctl === request) ctl = null; }
  }
  // call with each good fix; ahead: optional {points: [[lat,lon],...]} along the route in front of the car
  async function refresh(fix, ahead) {
    if (!fix || !valid([fix.lat, fix.lon]) || !(fix.acc >= 0) || fix.acc > 30 || ctl || now() < retryAt) return;
    if (now() - lastRequestAt < MIN_ANY_GAP_MS) return;
    while (recent.length && now() - recent[0] >= 60000) recent.shift();
    if (recent.length >= MAX_PER_MIN) return;
    const keys = wanted(fix, ahead);
    if (keys) await fetchTiles(keys);
  }
  return {
    current, refresh, signsNear, snap, status: dataStatus,
    reset() { generation++; ctl?.abort(); ctl = null; tiles.clear(); failures = 0; retryAt = -Infinity; },
    get stats() { return {tiles: tiles.size, requests, failures, retryInMs: Math.max(0, retryAt - now())}; },
  };
}
