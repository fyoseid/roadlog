import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
const route={id:'r0',provider:'osrm',trafficAware:false,distanceM:222,durationS:600,geometry:[[38,-94],[38.001,-94],[38.002,-94]],cumM:[0,111,222],bounds:[[38,-94],[38.002,-94]],steps:[{index:0,type:'depart',location:[38,-94],atM:0,distanceM:111,durationS:300},{index:1,type:'turn',modifier:'right',location:[38.001,-94],atM:111,distanceM:111,durationS:300},{index:2,type:'arrive',location:[38.002,-94],atM:222,distanceM:0,durationS:0}]};
test('returns contract NavState and proportional remaining ETA',()=>{const nav=createNavigator(route,{arriveRadiusM:5});const s=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:1000},1000);assert.ok(s.alongM>100&&s.alongM<120);assert.ok(s.remainingM>100&&s.remainingM<120);assert.ok(s.remainingS>250&&s.remainingS<350);assert.equal(s.gps,'ok');assert.equal(s.routeState,'on_route');assert.ok(Number.isFinite(s.etaMs));assert.ok(Number.isInteger(s.segIndex));});
test('weak and missing GPS are reported without accepting weak fixes',()=>{const nav=createNavigator(route,{gpsLostS:10,weakAccuracyM:50});assert.equal(nav.update({lat:38,lon:-94,acc:100,t:1000},1000).gps,'weak');assert.equal(nav.update(null,12000).gps,'lost');assert.equal(nav.update({lat:38,lon:-94,acc:5,t:13000},13000).gps,'ok');});
test('off-route request is reported without an internal cooldown',()=>{const nav=createNavigator(route,{offRouteM:30,offRouteFixes:2});const a=nav.update({lat:38.001,lon:-94.002,acc:5,t:1000},1000);const b=nav.update({lat:38.0011,lon:-94.002,acc:5,t:2000},2000);assert.equal(a.reroute,null);assert.deepEqual(b.reroute,{reason:'off_route'});});
test('setRoute resets route progress while retaining navigator instance',()=>{const nav=createNavigator(route);nav.update({lat:38.0015,lon:-94,acc:5,t:1000},1000);const next={...route,id:'r1',geometry:[[39,-95],[39.001,-95]],cumM:[0,111],distanceM:111};nav.setRoute(next);const s=nav.update({lat:39,lon:-95,acc:5,t:2000},2000);assert.ok(s.alongM<20);assert.equal(nav.route.id,'r1');});

test('progress follows the matched car position without a fixed 12m lag',()=>{const nav=createNavigator(route,{arriveRadiusM:5});const s=nav.update({lat:38.001,lon:-94,acc:5,t:1000},1000);assert.ok(Math.abs(s.alongM-111)<1);});
test('fresh weak fixes keep GPS weak rather than flickering to lost',()=>{const nav=createNavigator(route,{gpsLostS:10,weakAccuracyM:50});assert.equal(nav.update({lat:38,lon:-94,acc:100,t:1000},1000).gps,'weak');assert.equal(nav.update({lat:38,lon:-94,acc:120,t:9000},9000).gps,'weak');assert.equal(nav.update({lat:38,lon:-94,acc:110,t:17000},17000).gps,'weak');});
test('GPS starts weak and becomes lost only after the startup grace period',()=>{const nav=createNavigator(route,{gpsLostS:10});assert.equal(nav.update(null,1000).gps,'weak');assert.equal(nav.update(null,10999).gps,'weak');assert.equal(nav.update(null,11000).gps,'lost');});
test('steps are normalized into traversal order for looping routes',()=>{const looping={...route,steps:[{index:0,type:'depart',atM:0},{index:1,type:'turn',atM:180},{index:2,type:'turn',atM:90},{index:3,type:'arrive',atM:222}]};const nav=createNavigator(looping);assert.equal(nav.route.steps[1].atM,90);assert.equal(nav.route.steps[2].atM,180);});

test('rejects an implausible forward GPS jump without latching progress or arrival',()=>{
  // The synthetic route must extend beyond every normal fix. Otherwise the
  // 500-560m setup positions are correctly classified as beyond-destination.
  const longRoute={...route,geometry:[[38,-94],[38+2200/111195,-94]],
    cumM:[0,2200],distanceM:2200,durationS:1320,
    steps:[{type:'depart',atM:0},{type:'arrive',atM:2200}]};
  const nav=createNavigator(longRoute,{arriveRadiusM:5});
  for(let i=0;i<5;i++) nav.update({lat:38+(500+i*15)/111195,lon:-94,acc:5,speed:15,t:i*1000},i*1000);
  const jumped=nav.update({lat:38+1990/111195,lon:-94,acc:5,speed:15,t:5000},5000);
  assert.equal(jumped.arrived,false);
  assert.equal(jumped.routeState,'uncertain');
  assert.ok(jumped.alongM<600,'jump must not advance progress: '+jumped.alongM);
  const recovered=nav.update({lat:38+590/111195,lon:-94,acc:5,speed:15,t:6000},6000);
  assert.equal(recovered.arrived,false);
  assert.equal(recovered.routeState,'on_route');
  assert.ok(recovered.alongM<620,'normal fixes should recover: '+recovered.alongM);
});

test('follows the forward leg through an out-and-back U-turn',()=>{
  const geometry=[
    ...Array.from({length:51},(_,i)=>[38+i*20/111195,-94]),
    ...Array.from({length:50},(_,i)=>[38+(980-i*20)/111195,-94])
  ];
  const nav=createNavigator({...route,geometry,cumM:undefined,distanceM:1980,durationS:132});
  let s;
  for(let d=0,t=0;d<=1000;d+=20,t++) {
    s=nav.update({lat:38+d/111195,lon:-94,acc:5,speed:15,heading:0,t:t*1000},t*1000);
    assert.equal(s.reroute,null,'outbound reroute at '+d);
  }
  for(let d=980,t=51;d>=0;d-=20,t++) {
    s=nav.update({lat:38+d/111195,lon:-94,acc:5,speed:15,heading:180,t:t*1000},t*1000);
    assert.equal(s.reroute,null,'return reroute at '+d);
  }
  assert.ok(s.alongM>1900,'route progress should follow the return leg: '+s.alongM);
  assert.equal(s.routeState,'on_route');
});

test('far-ahead off-route projections still accumulate reroute evidence',()=>{
  const nav=createNavigator(route,{offRouteM:30,offRouteFixes:3});
  nav.update({lat:38,lon:-94,acc:5,speed:0,t:0},0);
  let s;
  for(let i=1;i<=3;i++) s=nav.update({lat:38.0015,lon:-94.002,acc:5,speed:15,t:i*1000},i*1000);
  assert.equal(s.routeState,'off_route');
  assert.deepEqual(s.reroute,{reason:'off_route'});
  assert.ok(s.alongM<50,'off-route projection must not advance route progress: '+s.alongM);
});

test('does not report arrival when route progress is near the end but GPS is outside the destination radius',()=>{
  const nav=createNavigator(route,{arriveRadiusM:35,offRouteM:55});
  const s=nav.update({lat:38.00195,lon:-93.99942,acc:5,speed:5,t:1000},1000);
  assert.ok(s.remainingM<10,'test fix should be near route end: '+s.remainingM);
  assert.equal(s.arrived,false,'being near the final route segment is not enough');
});

test('missing or invalid GPS fixes cannot preserve a stale arrival state',()=>{
  const nav=createNavigator(route,{arriveRadiusM:35,gpsLostS:10});
  const atEnd=nav.update({lat:38.002,lon:-94,acc:5,speed:0,t:1000},1000);
  assert.equal(atEnd.arrived,true);
  const missing=nav.update(null,2000);
  assert.equal(missing.gps,'ok','GPS watchdog grace period remains intact');
  assert.equal(missing.arrived,false,'arrival must require a fresh fix in this update');
  const invalid=nav.update({lat:91,lon:-94,acc:5,speed:0,t:3000},3000);
  assert.equal(invalid.arrived,false,'invalid coordinates must not reuse the previous fix');
  const fresh=nav.update({lat:38.002,lon:-94,acc:5,speed:0,t:4000},4000);
  assert.equal(fresh.arrived,true,'a fresh valid fix may confirm arrival again');
});

test('invalid and out-of-order GPS fixes downgrade stale GPS status until a fresh fix arrives',()=>{
  const nav=createNavigator(route,{gpsLostS:10});
  const good=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:1000},1000);
  assert.equal(good.gps,'ok');
  const malformed=nav.update({lat:91,lon:-94,acc:5,speed:5,t:2000},2000);
  assert.equal(malformed.gps,'weak','malformed coordinates must not preserve GPS ok');
  const stale=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:900},3000);
  assert.equal(stale.gps,'weak','out-of-order fixes must not restore GPS ok');
  const recovered=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:4000},4000);
  assert.equal(recovered.gps,'ok','a fresh valid fix restores reliable GPS');
  const lost=nav.update(null,15000);
  assert.equal(lost.gps,'lost','the watchdog still expires from the last accepted fix');
});

test('weak GPS cannot leave a stale arrival state active',()=>{
  const nav=createNavigator(route,{arriveRadiusM:35});
  const atEnd=nav.update({lat:38.002,lon:-94,acc:5,speed:0,t:1000},1000);
  assert.equal(atEnd.arrived,true);
  const weak=nav.update({lat:38.001,lon:-94,acc:120,speed:0,t:2000},2000);
  assert.equal(weak.gps,'weak');
  assert.equal(weak.arrived,false);
});

test('recomputes invalid cumulative geometry instead of accepting corrupt route progress',()=>{
  const broken={...route,cumM:[0,999,1]};
  const nav=createNavigator(broken);
  const s=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:1000},1000);
  assert.ok(Math.abs(s.alongM-111)<1,'alongM should use measured geometry: '+s.alongM);
});
test('rejects malformed route coordinates at navigator creation',()=>{
  assert.throws(()=>createNavigator({...route,geometry:[[38,-94],[91,-94]]}),/invalid coordinate/);
});
test('negative route duration is normalized to zero',()=>{
  const nav=createNavigator({...route,durationS:-20});
  const s=nav.update({lat:38.001,lon:-94,acc:5,speed:5,t:1000},1000);
  assert.equal(s.remainingS,0);
});

test('rejects a single impossible forward jump and recovers on the next valid fix',()=>{
  const longRoute={...route,geometry:[[38,-94],[38+2200/111195,-94]],
    cumM:[0,2200],distanceM:2200,durationS:1320,
    steps:[{type:'depart',atM:0},{type:'arrive',atM:2200}]};
  const nav=createNavigator(longRoute,{offRouteM:55});
  for(let t=0;t<5;t++) nav.update({lat:38+(500+t*15)/111195,lon:-94,acc:5,speed:15,t:t*1000},t*1000);
  const jumped=nav.update({lat:38+1990/111195,lon:-94,acc:5,speed:15,t:5000},5000);
  assert.equal(jumped.routeState,'uncertain');
  assert.equal(jumped.arrived,false);
  const s=nav.update({lat:38+590/111195,lon:-94,acc:5,speed:15,t:6000},6000);
  assert.ok(s.alongM<620,'progress should recover near 590m, not latch at route end: '+s.alongM);
  assert.equal(s.routeState,'on_route');
  assert.equal(s.arrived,false);
});
test('follows an overlapping U-turn return leg using GPS heading',()=>{
  const geometry=[
    ...Array.from({length:51},(_,i)=>[38+i*20/111195,-94]),
    ...Array.from({length:50},(_,i)=>[38+(980-i*20)/111195,-94])
  ];
  const nav=createNavigator({...route,geometry,cumM:undefined,distanceM:1980,durationS:132});
  let s;
  for(let d=0,t=0;d<=1000;d+=20,t++) {
    s=nav.update({lat:38+d/111195,lon:-94,acc:5,speed:15,heading:0,t:t*1000},t*1000);
  }
  for(let d=980,t=51;d>=0;d-=20,t++) {
    s=nav.update({lat:38+d/111195,lon:-94,acc:5,speed:15,heading:180,t:t*1000},t*1000);
  }
  assert.ok(s.alongM>1900,'return progress should reach end: '+s.alongM);
  assert.equal(s.routeState,'on_route');
  assert.equal(s.reroute,null);
});
