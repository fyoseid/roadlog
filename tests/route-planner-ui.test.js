import test from 'node:test';
import assert from 'node:assert/strict';
import {localInput,futureTime,checkedSet,canInsert,timeResult,plannerView} from '../js/route-planner-ui.js';
import {planLeave,planArrive} from '../js/nav/leaveby.js';

test('local planner rejects invalid, normalized and past times',()=>{
  const now=new Date(2030,0,1,9,0).getTime(), then=now+3600000;
  assert.equal(futureTime(localInput(then),now),then);
  for(const s of ['','2030-02-30T10:00','2030-01-01T09:00','2030-01-01T08:00','2030-01-01T25:00'])
    assert.equal(futureTime(s,now),null);
});
test('planner only accepts route sets preserving endpoints, ordered stops and avoids',()=>{
  const opts={origin:[39,-94],destination:[40,-94],stops:[[39.5,-94]],avoid:['toll'],roundTrip:true};
  const r={stops:opts.stops,durationS:60,distanceM:900,avoid:['toll'],avoidRequested:['toll']};
  const set={origin:opts.origin,destination:opts.destination,stops:opts.stops,avoidRequested:['toll'],routes:[r]};
  assert.equal(checkedSet(opts,set),set);
  for(const bad of [{...set,stops:[]},{...set,destination:[40,-95]},{...set,routes:[{...r,stops:[]}]},{...set,routes:[{...r,avoid:[],avoidRelaxed:true}]},{...set,routes:[{...r,durationS:NaN}]}])
    assert.throws(()=>checkedSet(opts,bad),{code:'plan_mismatch'});
});
test('round trips keep the turnaround last; existing stops and provider cap are retained',()=>{
  const route={stops:[[39.2,-94],[39.5,-94]],legs:[{index:0,endAtM:1000},{index:1,endAtM:2000}]};
  const place={lat:39.1,lon:-94,alongM:500};
  assert.ok(canInsert(route,place,true,[[39.2,-94]]));
  assert.equal(canInsert(route,{...place,alongM:2500},true,[[39.2,-94]]),false);
  assert.ok(canInsert(route,{...place,alongM:2500},false,route.stops));
  assert.equal(canInsert(route,place,true,Array(7).fill([39.2,-94])),false);
  assert.equal(canInsert(route,{...place,lat:39.2},false,route.stops),false);
});
test('planner renders escaped names, unknown detours and explicit estimated arrival',()=>{
  const p={category:'fuel',mode:'arrive_by',date:'2030-01-01T10:00',along:{results:[
    {name:'<img onerror=evil>',aheadM:100,error:'network'},
    {name:'Fuel',aheadM:100,addedS:92,addedM:200,etaMs:Date.now(),trafficAware:false}
  ]},when:{}};
  const html=plannerView(p,[{id:'fuel',label:'Gas'}]);
  assert.ok(html.includes('&lt;img onerror=evil&gt;'));
  assert.ok(!html.includes('<img onerror=evil>'));
  assert.match(html,/Detour estimate unavailable/);
  assert.match(html,/\+2 min/);
  assert.match(html,/no live traffic/);
  assert.equal((html.match(/data-act="planner-add"/g)||[]).length,1);
});
test('time results identify sources, ranges, and uncertainty',()=>{
  const at=new Date(2030,0,1,10,0).getTime();
  const leave=timeResult(planLeave({arriveBy:at,routeS:1200,forecast:false}));
  assert.match(leave,/Suggested departure/);
  assert.match(leave,/no forecast for this time/);
  assert.match(leave,/not a guarantee/);
  const arrive=timeResult(planArrive({departAt:at,routeS:1200,forecast:true,personal:{n:3,medianS:1200,lowS:900,highS:1400}}));
  assert.match(arrive,/Estimated arrival range/);
  assert.match(arrive,/Traffic forecast \+ Your real trip history/);
});

import {driveStopReady,driveStopPlan,driveStopResults} from '../js/route-planner-ui.js';
test('active stop search requires fresh accepted stationary on-route real GPS',()=>{
  const route={},now=10000,d={route,latestStateRoute:route,stopFixAccepted:true,
    latestState:{gps:'ok',routeState:'on_route',alongM:300},latestFix:{lat:39,lon:-94,t:now-500,speed:0},gate:{busy:false}};
  assert.equal(driveStopReady(d,now),true);
  for(const bad of [{demo:true},{gate:{busy:true}},{latestStateRoute:{}},{stopFixAccepted:false},
    {latestState:{...d.latestState,gps:'weak'}},{latestState:{...d.latestState,routeState:'off_route'}},
    {latestState:{...d.latestState,arrived:true}},
    ...[undefined,NaN,-1,0.5,5].map(speed=>({latestFix:{...d.latestFix,speed}})),
    {latestFix:{...d.latestFix,t:now-3001}}])assert.equal(driveStopReady({...d,...bad},now),false);
});
test('active insertion preserves unvisited stops and rejects passed or ambiguous stops',()=>{
  const route={stops:[[39.2,-94],[39.5,-94]],legs:[{index:0,endAtM:1000},{index:1,endAtM:2000}]};
  const place={lat:39.3,lon:-94,alongM:1500},remaining=[route.stops[1]];
  assert.deepEqual(driveStopPlan(route,1200,place,remaining,true),{stops:[[39.3,-94],[39.5,-94]],insertAt:0});
  // Navigator counts a stop 15m early. Corridor engine must agree or no insertion.
  assert.equal(driveStopPlan(route,990,place,remaining,true),null);
  assert.equal(driveStopPlan(route,1550,place,remaining,true),null);
  assert.equal(driveStopPlan(route,1200,{...place,alongM:2100},remaining,true),null);
  assert.equal(driveStopPlan(route,2100,{...place,alongM:2200},[],true),null);
  assert.equal(driveStopPlan(route,1200,place,Array(8).fill([39,-94]),false),null);
  assert.deepEqual(driveStopPlan(route,2100,{...place,alongM:2200},[],false)?.stops,[[39.3,-94]]);
});
test('active stop list escapes provider names and only enables estimated detours',()=>{
  const html=driveStopResults([{name:'<script>',aheadM:300,error:'failure'},
    {name:'Fuel',aheadM:500,addedS:61,addedM:1600,etaMs:0,trafficAware:false}]);
  assert.match(html,/&lt;script&gt;/);assert.ok(!html.includes('<script>'));
  assert.match(html,/\+2 min/);assert.match(html,/no live traffic/);
  assert.equal((html.match(/data-drive-stop-add=/g)||[]).length,1);
});
