// Optional OpenStreetMap context. Missing, conflicting, conditional or stale data
// is never guessed. Mapped signals/stop signs are landmarks, not instructions.
import {SERVICES} from './config.js';
import {hav} from './geo.js';
import {matchPosition} from './nav/matching.js';

export function parseSpeedLimit(value) {
  const m = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kph)?$/i);
  if (!m || +m[1] <= 0) return null;
  const mph = m[2]?.toLowerCase() === 'mph' ? +m[1] : +m[1] / 1.609344;
  return mph <= 100 ? Math.round(mph) : null;
}
const delta = (a,b) => Math.abs(((a-b+540)%360)-180);
function roadLimit(tags, heading, direction) {
  if (Object.keys(tags).some(k => k.startsWith('maxspeed') && k.includes('conditional'))) return null;
  if (tags['maxspeed:forward'] || tags['maxspeed:backward']) {
    if (!Number.isFinite(heading)) return null;
    const d = delta(heading,direction);
    if (d>45 && d<135) return null;
    return parseSpeedLimit(tags[d<=45?'maxspeed:forward':'maxspeed:backward'] || tags.maxspeed);
  }
  return parseSpeedLimit(tags.maxspeed);
}
const valid = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=90 && Math.abs(p[1])<=180;
export function parseRoadInfo(data) {
  const roads=[], signs=[];
  for (const e of Array.isArray(data?.elements)? data.elements:[]) {
    if (e.type==='way' && Array.isArray(e.geometry)) {
      const geometry=e.geometry.map(p=>[p.lat,p.lon]);
      if (geometry.length>=2 && geometry.every(valid)) {
        // bounding box for a cheap distance pre-check in limitAt
        let s=90,w=180,n=-90,ea=-180; for (const [la,lo] of geometry) { s=Math.min(s,la); n=Math.max(n,la); w=Math.min(w,lo); ea=Math.max(ea,lo); }
        roads.push({id:e.id,geometry,tags:e.tags||{},bbox:[s,w,n,ea]});
      }
    } else if (e.type==='node' && ['stop','traffic_signals'].includes(e.tags?.highway) && valid([e.lat,e.lon])) {
      signs.push({id:e.id,lat:e.lat,lon:e.lon,type:e.tags.highway});
    }
  }
  return {roads,signs};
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
    return {distance:m.distanceM,limit:roadLimit(road.tags,heading,m.bearing),wrong:heading!==null&&wrong,aligned};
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
  return `[out:json][timeout:15];(way["highway"~"^(${ROAD_TYPES})$"]${box};node["highway"~"^(traffic_signals|stop)$"]${box};);out geom;`;
}

// Retry-After is either seconds or an HTTP date; capped at 15 min so a bad header can't disable road data for the drive
export function retryAfterMs(value, nowMs = Date.now()) {
  const v = String(value ?? '').trim(); if (!v) return 0;
  const ms = /^\d+(\.\d+)?$/.test(v) ? +v * 1000 : Date.parse(v) - nowMs;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 15 * 60000) : 0;
}
export function createRoadInfo({fetcher = fetch, now = Date.now, onUpdate = () => {}, endpoints = SERVICES.overpass, ttlMs = TILE_TTL_MS, maxTiles = MAX_TILES} = {}) {
  const tiles = new Map();            // key -> {data, at, used}
  const recent = [];                 // request times in the last minute
  let ctl = null, lastRequestAt = -Infinity, generation = 0, failures = 0, retryAt = -Infinity, server = endpoints.length > 1 ? 1 : 0, requests = 0;
  const fresh = key => { const t = tiles.get(key); return t && now() - t.at < ttlMs ? t : null; };
  function current(fix, state) {
    if (!fix || !valid([fix.lat, fix.lon])) return {limit: null, signs: []};
    const need = tilesAround(fix.lat, fix.lon), have = need.map(fresh);
    // a limit near a tile edge needs every tile around it; without them it would be a guess
    if (have.some(t => !t)) return {limit: null, signs: have.filter(Boolean).flatMap(t => t.data.signs)};
    const seen = new Set(), roads = [], signs = [];
    for (const t of have) {
      t.used = now();
      for (const r of t.data.roads) if (!seen.has('w' + r.id)) { seen.add('w' + r.id); roads.push(r); }
      for (const g of t.data.signs) if (!seen.has('n' + g.id)) { seen.add('n' + g.id); signs.push(g); }
    }
    return {limit: limitAt({roads, signs}, fix, state), signs};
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
    current, refresh,
    reset() { generation++; ctl?.abort(); ctl = null; tiles.clear(); failures = 0; retryAt = -Infinity; },
    get stats() { return {tiles: tiles.size, requests, failures, retryInMs: Math.max(0, retryAt - now())}; },
  };
}
