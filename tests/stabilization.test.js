import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
import {matchPosition} from '../js/nav/matching.js';
import {cumulative} from '../js/geo.js';
import {createTracker} from '../js/tracker.js';
import {createSim} from '../js/sim.js';
import {rerouteRoutes} from '../js/routing.js';
import {sheetAction} from '../js/sheets.js';
import * as places from '../js/places.js';
import {parseRoadInfo,parseSpeedLimit,limitAt,createRoadInfo} from '../js/roadinfo.js';
import {SERVICES as __S} from '../js/config.js';
// These tests check the no-traffic (OSRM) path; traffic tests set a token themselves.
__S.mapbox.token = '';
const coords=[[39,-94],[39.001,-94]];
const cum=cumulative(coords);
const route={geometry:coords,coords,cum,cumM:cum,distanceM:cum[1],distance:cum[1],durationS:20,duration:20,steps:[{type:'depart',atM:0,at:0},{type:'arrive',atM:cum[1],at:cum[1]}]};
const fix=(t, lat=39.001, extra={})=>({t,lat,lon:-94,speed:0,acc:5,...extra});
test('old, future, duplicate and negative-accuracy fixes cannot confirm arrival',()=>{
  const n=createNavigator(route);
  assert.equal(n.update(fix(1000),50000).arrived,false);
  assert.equal(n.update(fix(90000),50001).gps,'weak');
  assert.equal(n.update(fix(50002),50002).arrived,true);
  assert.equal(n.update(fix(50002),50003).arrived,false);
  const invalid=n.update(fix(50004,39.001,{acc:-1}),50004);
  assert.equal(invalid.gps,'weak');assert.equal(invalid.arrived,false);
  assert.equal(n.update(fix(50005),50005).arrived,true);
});
test('repeated stale samples do not keep the GPS watchdog alive',()=>{
  const n=createNavigator(route);
  n.update(fix(1000),1000);
  assert.equal(n.update(fix(1000),11000).gps,'lost');
});
test('wrong-way match pauses directions before requesting reroute',()=>{
 const n=createNavigator(route);
 const first=n.update(fix(1000,39.0005,{speed:5,heading:180}),1000);
 assert.equal(first.routeState,'uncertain');
 const second=n.update(fix(2000,39.0004,{speed:5,heading:180}),2000);
 assert.equal(second.routeState,'off_route');assert.equal(second.reroute.reason,'wrong_way');
});
test('dense local matching expands window when nearest segment lies outside it',()=>{
 const geometry=Array.from({length:60},(_,i)=>[39+i*.00001,-94]);
 const m=matchPosition({geometry},geometry[58],{previousSegmentIndex:0});
 assert.ok(m.segmentIndex>=57);assert.ok(m.distanceM<0.1);
});
test('live speed rejects excessive and inconsistent reading',()=>{
 const tracker=createTracker(0);
 tracker.push(fix(0,39,{speed:0}));
 tracker.push(fix(1000,39,{speed:500}));
 assert.equal(tracker.summary(1000).currentMs,0);
 tracker.push(fix(2000,39,{speed:60}));
 assert.equal(tracker.summary(2000).currentMs,0);
});
test('demo endpoint keeps emitting distinct fixes for arrival confirmation',()=>{
 let fixes=[];const sim=createSim(route,f=>fixes.push(f),12);
 for(let i=0;i<10;i++)sim.step();
 assert.ok(fixes.at(-1).t>fixes.at(-2).t);
 assert.equal(fixes.at(-1).speed,0);
 const nav=createNavigator(route);
 const end=fixes.slice(-2).map(f=>nav.update(f,f.t));
 assert.ok(end.every(s=>s.arrived));
});
test('reroute asks for alternatives then ranks fastest; retry without impossible heading',async()=>{
 const original=globalThis.fetch;let urls=[];
 const raw=d=>({distance:1000,duration:d,geometry:{coordinates:[[-94,39],[-94,39.001]]},legs:[]});
 globalThis.fetch=async url=>{urls.push(url);return {ok:true,json:async()=>urls.length===1?{code:'NoRoute'}:{code:'Ok',routes:[raw(200),raw(100),raw(150)]}}};
 try{const set=await rerouteRoutes(coords[0],coords[1],{heading:90});
 assert.match(urls[0],/alternatives=2/);assert.match(urls[0],/bearings=/);assert.doesNotMatch(urls[1],/bearings=/);
 assert.deepEqual(set.routes.map(r=>r.durationS),[100,150,200]);}
 finally{globalThis.fetch=original;}
});
test('named locations can be created, renamed, removed and distinguish neighboring IDs',()=>{
 const data=new Map();globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 const p={lat:39,lon:-94,name:'Original',id:'a',sub:'123 Main'};
 assert.equal(places.saveNamed(p,'Home'),true);
 assert.equal(places.saveNamed(p,'Our Home'),true);
 assert.equal(places.saved().length,1);assert.equal(places.saved()[0].name,'Our Home');
 assert.equal(places.saveNamed({...p,id:'b'},'Work'),true);assert.equal(places.saved().length,2);
 assert.equal(places.removeSaved(p),true);assert.equal(places.saved().length,1);
 assert.equal(places.saveNamed(p,' '),false);
});
test('swipe expands, collapses and ignores short movement',()=>{
 assert.equal(sheetAction('normal',-60),'expanded');assert.equal(sheetAction('expanded',60),'normal');
 assert.equal(sheetAction('normal',60),'collapsed');assert.equal(sheetAction('collapsed',-60),'normal');assert.equal(sheetAction('normal',2),null);
});
test('mapped speed uses explicit tags, never estimated routing speed',()=>{
 assert.equal(parseSpeedLimit('35 mph'),35);assert.equal(parseSpeedLimit('50'),31);assert.equal(parseSpeedLimit('signals'),null);assert.equal(parseSpeedLimit('35 mph;45 mph'),null);
 const info=parseRoadInfo({elements:[{type:'way',id:1,tags:{maxspeed:'35 mph'},geometry:coords.map(([lat,lon])=>({lat,lon}))},{type:'node',id:2,lat:39.0005,lon:-94,tags:{highway:'stop'}},{type:'node',id:3,lat:39.0005,lon:-94,tags:{highway:'traffic_signals'}}]});
 const f=fix(1000,39.0005,{speed:5,heading:0});
 assert.equal(limitAt(info,f,'on_route'),35);assert.equal(limitAt(info,f,'uncertain'),null);assert.equal(limitAt(info,{...f,acc:30},'on_route'),null);
 assert.deepEqual(info.signs.map(s=>s.type),['stop','traffic_signals']);
 info.roads.push({...info.roads[0],id:4,tags:{maxspeed:'45 mph'}});
 assert.equal(limitAt(info,f,'on_route'),null);
});
test('directional and conditional limits are conservative',()=>{
 const road={id:1,geometry:coords,tags:{'maxspeed:forward':'25 mph','maxspeed:backward':'35 mph'}};
 const f=fix(1000,39.0005,{speed:5,heading:0});
 assert.equal(limitAt({roads:[road]},f,'on_route'),25);
 assert.equal(limitAt({roads:[road]},{...f,heading:180},'on_route'),35);
 assert.equal(limitAt({roads:[road]},{...f,heading:null},'on_route'),null);
 road.tags['maxspeed:conditional']='20 mph @ (school)';
 assert.equal(limitAt({roads:[road]},f,'on_route'),null);
});
test('road data cache is rate-limited, expires and clears on reset',async()=>{
 let now=1000,calls=0;const f=fix(1000,39.0005,{speed:5,heading:0});
 const client=createRoadInfo({now:()=>now,fetcher:async()=>{calls++;return {ok:true,json:async()=>({elements:[{type:'way',id:1,tags:{maxspeed:'35 mph'},geometry:coords.map(([lat,lon])=>({lat,lon}))}]})}}});
 await client.refresh(f);assert.equal(client.current(f,'on_route').limit,35);
 await client.refresh(f);assert.equal(calls,1);
 now=62000;assert.equal(client.current(f,'on_route').limit,35);   // tiles are kept 30 min (Claude, roadinfo cache)
 now=1000+31*60000;assert.equal(client.current(f,'on_route').limit,null);
 client.reset();assert.deepEqual(client.current(f,'on_route'),{limit:null,signs:[]});
});

test('vector basemap switches to raster on initialization failure or context loss', async()=>{
  const {startVectorBasemap}=await import('../js/mapview.js');
  let fallback=0,ready=0,removed=0;
  const handlers={};
  startVectorBasemap({loadStyle:async()=>({}),mount:()=>({getMaplibreMap:()=>({on:(event,fn)=>handlers[event]=fn})}),remove:()=>removed++,onReady:()=>ready++,onFallback:()=>fallback++});
  await new Promise(r=>setImmediate(r));
  handlers.load(); assert.equal(ready,1);
  handlers.webglcontextlost(); handlers.webglcontextlost();
  assert.equal(fallback,1);assert.equal(removed,1);
  startVectorBasemap({loadStyle:async()=>{throw Error('offline')},mount:()=>{throw Error('must not mount')},remove:()=>removed++,onReady:()=>ready++,onFallback:()=>fallback++});
  await new Promise(r=>setImmediate(r));
  assert.equal(fallback,2);assert.equal(ready,1);
});
test('vector basemap times out instead of hiding raster forever',async()=>{
  const {startVectorBasemap}=await import('../js/mapview.js');
  let fallback=0,mounted=false,resolve;
  const pending=new Promise(r=>resolve=r);
  startVectorBasemap({loadStyle:()=>pending,mount:()=>{mounted=true},remove:()=>{},onReady:()=>{},onFallback:()=>fallback++,timeoutMs:5});
  await new Promise(r=>setTimeout(r,20));
  resolve({});await new Promise(r=>setImmediate(r));
  assert.equal(fallback,1);assert.equal(mounted,false);
});
