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
      if (geometry.length>=2 && geometry.every(valid)) roads.push({id:e.id,geometry,tags:e.tags||{}});
    } else if (e.type==='node' && ['stop','traffic_signals'].includes(e.tags?.highway) && valid([e.lat,e.lon])) {
      signs.push({id:e.id,lat:e.lat,lon:e.lon,type:e.tags.highway});
    }
  }
  return {roads,signs};
}
export function limitAt(info, fix, routeState) {
  if (!info || !fix || !valid([fix.lat,fix.lon]) || !Number.isFinite(fix.acc) || fix.acc<0 || fix.acc>18 || routeState!=='on_route') return null;
  const heading=Number.isFinite(fix.heading)&&fix.speed>=2 ? fix.heading:null;
  const p=[fix.lat,fix.lon];
  const candidates=info.roads.map(road=>{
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
export function createRoadInfo({fetcher=fetch, now=Date.now, onUpdate=()=>{}}={}) {
  let data=null, center=null, fetchedAt=0, attemptedAt=-Infinity, ctl=null, generation=0;
  function current(fix,state) {
    if (!fix||!data||now()-fetchedAt>60000||hav(center,[fix.lat,fix.lon])>450) return {limit:null,signs:[]};
    return {limit:limitAt(data,fix,state),signs:data.signs};
  }
  async function refresh(fix) {
    if (!fix||!valid([fix.lat,fix.lon])||fix.acc>30||fix.acc<0||ctl||now()-attemptedAt<30000) return;
    if(data&&now()-fetchedAt<45000&&hav(center,[fix.lat,fix.lon])<250)return;
    const here=[fix.lat,fix.lon], ticket=++generation;
    attemptedAt=now(); ctl=new AbortController(); const request=ctl;
    const timer=setTimeout(()=>request.abort(),10000);
    try {
      const area=`(around:650,${here[0].toFixed(5)},${here[1].toFixed(5)})`;
      const query=`[out:json][timeout:8];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"]${area};node["highway"~"^(traffic_signals|stop)$"]${area};);out geom;`;
      const response=await fetcher(SERVICES.overpass[1],{method:'POST',body:'data='+encodeURIComponent(query),headers:{'Content-Type':'application/x-www-form-urlencoded'},signal:request.signal});
      if(!response.ok)throw new Error('Road data unavailable');
      const parsed=parseRoadInfo(await response.json());
      if(ticket!==generation||request.signal.aborted)return;
      data=parsed; center=here; fetchedAt=now(); onUpdate();
    } catch {} finally { clearTimeout(timer); if(ctl===request)ctl=null; }
  }
  return {current,refresh,reset(){generation++;ctl?.abort();ctl=null;data=null;center=null;fetchedAt=0;attemptedAt=-Infinity;}};
}
