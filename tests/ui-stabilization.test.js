import test from 'node:test';
import assert from 'node:assert/strict';
import {rank,searchPhoton} from '../js/search.js';
import {placeAddress,searchHome,laneRow,routeChoiceCards,personalTripEstimate,discoveryCategories} from '../js/ui.js';
import * as places from '../js/places.js';

test('Photon keeps street address even when street equals the result title',async()=>{
  const old=globalThis.fetch;
  globalThis.fetch=async()=>({ok:true,json:async()=>({features:[{geometry:{coordinates:[-94,39]},properties:{name:'123 Main St',street:'Main St',housenumber:'123',city:'Example City',state:'KS',osm_type:'N',osm_id:1}}]})});
  try { const [r]=await searchPhoton('123 Main St',[39,-94]); assert.equal(r.address,'123 Main St, Example City, KS'); assert.equal(r.hasStreet,true); }
  finally {globalThis.fetch=old;}
});
test('duplicate with hours preserves the verified address and hours',()=>{
  const [r]=rank([{name:'Cafe',lat:39,lon:-94,distM:10,address:'123 Main',hasStreet:true},{name:'Cafe',lat:39,lon:-94,distM:11,address:'City',hasStreet:false,hours:{always:true},poi:true}],'cafe');
  assert.equal(r.address,'123 Main');assert.equal(r.hasStreet,true);assert.ok(r.hours);
});
test('saved addresses survive rename and refresh without changing name',()=>{
  const data=new Map(),previous=globalThis.localStorage;
  globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  try{
    const p={id:'a',name:'Original',lat:39,lon:-94,hasStreet:false};
    assert.ok(places.saveNamed(p,'Home'));assert.ok(places.updateSavedAddress(p,'123 Main'));
    assert.equal(places.saved()[0].name,'Home');assert.equal(places.saved()[0].hasStreet,true);
    assert.ok(places.saveNamed(places.saved()[0],'Our Home'));assert.equal(places.saved()[0].sub,'123 Main');
    assert.ok(places.removeSaved(p));assert.equal(places.saved().length,0);
  }finally{globalThis.localStorage=previous;}
});
test('missing saved address is honest and includes coordinates',()=>{
  const p={id:'a',name:'Home',lat:39,lon:-94,hasStreet:false};
  assert.equal(placeAddress(p),'Address unavailable · 39.00000, -94.00000');
  assert.match(searchHome({cats:[],saved:[p],recent:[],gpsOff:false,tripsAt:()=>0}),/Address unavailable · 39\.00000, -94\.00000/);
});

import {upcomingTurns} from '../js/ui.js';
test('upcoming turn list uses current accepted maneuver and relative distances',()=>{
 const route={steps:[{type:'depart',atM:0,name:'Start'},{type:'turn',modifier:'right',name:'Main <Street>',atM:200},{type:'turn',modifier:'left',name:'Oak',atM:500},{type:'arrive',atM:900}]};
 const html=upcomingTurns(route,{stepIndex:1},{reliable:true,availability:'ready',current:{distanceM:100}},'Home');
 assert.doesNotMatch(html,/Start/);assert.match(html,/Main &lt;Street&gt;/);assert.match(html,/Oak/);assert.match(html,/Next · 350 ft/);assert.match(html,/Then · 0.2 mi/);assert.match(html,/Home/);
});
test('turn preview pauses rather than displays stale navigation',()=>{
 const r={steps:[{type:'turn',name:'Old Road',atM:300}]};
 const html=upcomingTurns(r,{stepIndex:0},{reliable:false,availability:'gps_lost',current:{distanceM:20}},'Home');
 assert.match(html,/Directions paused/);assert.doesNotMatch(html,/Old Road/);
});

import {loadMarkerSelector,driveMarkerPoint,roadSignMarkerPoint} from '../js/mapview.js';
test('optional marker engine loads only when its capability exists and fails back safely',async()=>{
 let called=0;
 const select=()=>null;
 const load=async()=>{called++;return {markerPosition:select};};
 assert.equal(await loadMarkerSelector({},load),null);
 assert.equal(called,0);
 assert.equal(await loadMarkerSelector({snapToRoad(){}},load),select);
 assert.equal(called,1);
 assert.equal(await loadMarkerSelector({snapToRoad(){}},async()=>{throw Error('offline');}),null);
});
test('display point uses route or cached road only for accepted reliable fixes, with no demo road lookup',()=>{
 const fix={lat:39,lon:-94}, on={gps:'ok',fixAccepted:true,routeState:'on_route'};
 const routePoint=[39.0001,-94],roadPoint=[39,-94.0001],raw=[39,-94];
 let calls=0;
 const road={snap(f){calls++;assert.equal(f,fix);return {point:roadPoint};}};
 const select=(state,f,snap)=>({point:state.routeState==='on_route'?routePoint:snap?.point??raw});
 assert.deepEqual(driveMarkerPoint(on,fix,road,select),routePoint);
 const off={...on,routeState:'off_route'};
 assert.deepEqual(driveMarkerPoint(off,fix,road,select),roadPoint);
 assert.deepEqual(driveMarkerPoint(off,fix,road,select,true),raw);
 assert.deepEqual(driveMarkerPoint({...off,gps:'weak'},fix,road,select),raw);
 assert.deepEqual(driveMarkerPoint({...off,gps:'lost'},fix,road,select),raw);
 assert.deepEqual(driveMarkerPoint({...off,fixAccepted:false},fix,road,select),raw);
 assert.deepEqual(driveMarkerPoint(off,fix,road,null),raw);
 assert.deepEqual(driveMarkerPoint(on,fix,road,()=>({point:[NaN,0]})),raw);
 assert.equal(driveMarkerPoint(on,null,road,select),null);
 assert.equal(calls,1);
 assert.deepEqual(fix,{lat:39,lon:-94});
});
test('marker integration delegates to Claude route and road selector when present',async t=>{
 const engine=await import('../js/roadinfo.js');
 if(!engine.snapToRoad)return t.skip('Claude display engine not integrated yet');
 const select=await loadMarkerSelector(engine);
 assert.equal(typeof select,'function');
 const fix={lat:39,lon:-94,acc:5},state={gps:'ok',fixAccepted:true,routeState:'on_route',offsetM:5,snapped:[39.00001,-94]};
 const snap={point:[39,-94.00001]},road={snap:()=>snap};
 assert.deepEqual(driveMarkerPoint(state,fix,road,select),state.snapped);
 assert.deepEqual(driveMarkerPoint({...state,offsetM:50},fix,road,select),[39,-94]);
 assert.deepEqual(driveMarkerPoint({...state,routeState:'off_route'},fix,road,select),snap.point);
 assert.deepEqual(driveMarkerPoint({...state,routeState:'off_route'},fix,road,select,true),[39,-94]);
});

import {editStops,sameStops,stopEditor,arrowSvg} from '../js/ui.js';
test('ordered map stops can be added, moved and removed without mutating input',()=>{
 const a=[[39,-94],[40,-95]], b=editStops(a,'add',0,[41,-96]);
 assert.deepEqual(b,[[39,-94],[40,-95],[41,-96]]);
 assert.deepEqual(editStops(b,'up',2),[[39,-94],[41,-96],[40,-95]]);
 assert.deepEqual(editStops(b,'down',0),[[40,-95],[39,-94],[41,-96]]);
 assert.deepEqual(editStops(b,'remove',1),[[39,-94],[41,-96]]);
 assert.deepEqual(a,[[39,-94],[40,-95]]);
 assert.equal(editStops(Array(8).fill(a[0]),'add',0,[41,-96]).length,8);
 assert.deepEqual(editStops(a,'add',0,[95,-96]),a);
 assert.equal(sameStops(a,[[39,-94],[40,-95]]),true);
 assert.equal(sameStops(a,[a[1],a[0]]),false);
 assert.match(stopEditor(a),/Move stop 1 up/);
 assert.match(stopEditor(a,true),/Cancel map selection/);
 assert.equal(arrowSvg({type:'waypoint'}),arrowSvg({type:'arrive'}));
});

import {trafficPreview,trafficDelayText} from '../js/ui.js';
import {trafficParts,trafficGeometry} from '../js/mapview.js';
test('traffic UI is hidden for OSRM/demo/unreliable GPS and labels estimates only',()=>{
 const route={trafficAware:true,durationS:422,durationTypicalS:300,trafficDelayS:122}, state={gps:'ok',routeState:'on_route'},data={available:true,delayS:61};
 assert.match(trafficPreview(route),/Live traffic \(Mapbox\).*Typical.*\+2 min/);
 assert.doesNotMatch(trafficPreview({...route,trafficAware:false}),/Live traffic \(Mapbox\)/);
 assert.match(trafficDelayText(route,state,data,false,120000),/\+2 min traffic estimate · 2 min old/);
 assert.equal(trafficDelayText(route,state,data,true),'');
 assert.equal(trafficDelayText(route,{...state,gps:'weak'},data),'');
 assert.equal(trafficDelayText({...route,trafficAware:false},state,data),'');
});
test('traffic overlay geometry respects provider run boundaries and neutral unknowns',()=>{
 const route={trafficAware:true,coords:[[39,-94],[39.001,-94],[39.002,-94]],cum:[0,100,200],traffic:[{fromM:25,toM:175,level:'unknown'},{fromM:0,toM:10,level:'bogus'},{fromM:90,toM:300,level:'heavy'}]};
 const parts=trafficParts(route);assert.equal(parts.length,2);assert.equal(parts[0].color,parts[1].color);
 assert.deepEqual(trafficGeometry(route,parts[0],100),[[39.001,-94],[39.00175,-94]]);
 assert.deepEqual(trafficParts({...route,trafficAware:false}),[]);
});

import {ensureTrafficMonitor} from '../js/ui.js';
test('traffic monitor initializes after an OSRM route recovers via reroute, once per drive',async()=>{
 const drive={demo:false,route:{trafficAware:false}};let loads=0,checks=[];
 const load=async()=>{loads++;return {createTrafficMonitor:()=>({checked:t=>checks.push(t)})}};
 assert.equal(await ensureTrafficMonitor(drive,()=>true,load),false);
 assert.equal(loads,0);
 drive.route={trafficAware:true};
 const first=ensureTrafficMonitor(drive,()=>true,load,()=>123);
 const second=ensureTrafficMonitor(drive,()=>true,load,()=>123);
 assert.equal(first,second);assert.equal(await first,true);
 assert.equal(loads,1);assert.deepEqual(checks,[123]);
 assert.equal(await ensureTrafficMonitor(drive,()=>true,load),false);
 drive.route={trafficAware:false};assert.equal(await ensureTrafficMonitor(drive,()=>true,load),false);
 drive.route={trafficAware:true};assert.equal(await ensureTrafficMonitor(drive,()=>true,load),false);
 assert.equal(loads,1);
});
test('traffic monitor ignores demo, ended drives and fallback while module loads; can retry',async()=>{
 let loads=0,active=true,resolve;
 const drive={demo:true,route:{trafficAware:true}};
 const load=()=>{loads++;return new Promise(r=>{resolve=r})};
 assert.equal(await ensureTrafficMonitor(drive,()=>active,load),false);assert.equal(loads,0);
 drive.demo=false;
 const pending=ensureTrafficMonitor(drive,()=>active,load);await Promise.resolve();active=false;
 resolve({createTrafficMonitor(){throw Error('must not initialize')}});assert.equal(await pending,false);
 assert.equal(drive.monitor,undefined);
 active=true;const pending2=ensureTrafficMonitor(drive,()=>active,load);await Promise.resolve();drive.route={trafficAware:false};
 resolve({createTrafficMonitor(){throw Error('must not initialize')}});assert.equal(await pending2,false);
 drive.route={trafficAware:true};
 assert.equal(await ensureTrafficMonitor(drive,()=>active,()=>Promise.reject(Error('module unavailable'))),false);
 assert.equal(await ensureTrafficMonitor(drive,()=>active,async()=>({createTrafficMonitor:()=>({checked(){}})})),true);
});

import {refreshCheckedTraffic,trafficSnapshot,trafficLegend} from '../js/ui.js';
test('preview traffic delay reconciles displayed total and typical ETA rounding',()=>{
 const r={trafficAware:true,duration:611,durationTypicalS:481,trafficDelayS:130};
 assert.match(trafficPreview(r),/Typical 8 min · \+2 min traffic/);
 assert.match(trafficPreview({...r,duration:31,durationTypicalS:12,trafficDelayS:19}),/Typical 1 min · \+0 min traffic/);
 assert.match(trafficPreview({...r,duration:420,trafficDelayS:0}),/Typical 8 min · 1 min faster than typical/);
 assert.match(trafficPreview({...r,durationTypicalS:null}),/Delay unavailable/);
 assert.match(trafficPreview({...r,trafficDelayS:null}),/Delay unavailable/);
 assert.match(trafficPreview({...r,duration:3601,durationTypicalS:3490,trafficDelayS:111}),/Typical 58 min · \+2 min traffic/);
});
test('refresh integration is optional, rejects nontraffic and mismatched stops, preserves original route',()=>{
 const route={trafficAware:true}, state={alongM:50}, stops=[[39,-94]], correct={stops}, wrong={stops:[]};
 let calls=0;const api={refreshTraffic:(r,s,set)=>{calls++;assert.equal(r,route);assert.equal(s,state);assert.deepEqual(set.routes,[correct]);return true;}};
 assert.equal(refreshCheckedTraffic({},route,state,{trafficAware:true,routes:[correct]},stops),false);
 assert.equal(refreshCheckedTraffic(api,route,state,{trafficAware:false,routes:[correct]},stops),false);
 assert.equal(refreshCheckedTraffic(api,route,state,{trafficAware:true,routes:[wrong]},stops),false);
 assert.equal(refreshCheckedTraffic(api,route,state,{trafficAware:true,routes:[wrong,correct]},stops),true);
 assert.equal(calls,1);
});
test('map uses refreshed runs ahead, clips overshoot and falls back when before refreshed segment',()=>{
 const route={trafficAware:true,coords:[[39,-94],[39.001,-94],[39.002,-94]],cum:[0,100,200],
  traffic:[{fromM:0,toM:200,level:'low'}],liveTraffic:{at:1000,alongM:100,traffic:[{fromM:100,toM:240,level:'heavy'}]}};
 assert.equal(trafficSnapshot(route,100),route.liveTraffic);
 assert.equal(trafficSnapshot(route,49),null);
 assert.equal(trafficParts(route,49)[0].level,'low');
 const [fresh]=trafficParts(route,100);assert.equal(fresh.level,'heavy');assert.equal(fresh.toM,200);
 assert.deepEqual(trafficGeometry(route,fresh,150),[[39.0015,-94],[39.002,-94]]);
 assert.match(trafficLegend(route,100),/Heavy/);
 assert.equal(trafficLegend({...route,liveTraffic:{...route.liveTraffic,traffic:[]}},100),'');
});

import {normalizeAvoid,sameAvoid,readAvoid,saveAvoid,toggleAvoid,avoidOptions,avoidNotice,respectsAvoid,preview} from '../js/ui.js';
test('avoid preferences persist in canonical order and invalid storage is harmless',()=>{
 const previous=globalThis.localStorage, data=new Map();
 globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 try{
  assert.deepEqual(readAvoid(),[]);
  assert.deepEqual(saveAvoid(['ferry','toll','toll','invalid']),['toll','ferry']);
  assert.deepEqual(readAvoid(),['toll','ferry']);
  assert.deepEqual(toggleAvoid(readAvoid(),'motorway'),['motorway','toll','ferry']);
  assert.deepEqual(toggleAvoid(readAvoid(),'toll'),['motorway','ferry']);
  assert.deepEqual(toggleAvoid(readAvoid(),'constructor'),['motorway','ferry']);
  data.set('roadlog.routeAvoid.v1','broken'); assert.deepEqual(readAvoid(),[]);
  globalThis.localStorage={getItem(){throw Error('blocked')},setItem(){throw Error('blocked')}};
  assert.deepEqual(readAvoid(),[]);assert.deepEqual(saveAvoid(['toll']),['toll']);
 }finally{globalThis.localStorage=previous;}
});
test('avoid toggles are accessible and preview is gated on engine support',()=>{
 const html=avoidOptions(['toll']);
 assert.match(html,/data-avoid="motorway" aria-pressed="false"/);
 assert.match(html,/data-avoid="toll" aria-pressed="true"/);
 assert.match(html,/data-avoid="ferry" aria-pressed="false"/);
 const args={dest:{name:'Place',lat:39,lon:-94},route:null};
 assert.doesNotMatch(preview(args),/Avoid on this route/);
 assert.match(preview({...args,avoid:['toll']}),/Avoid on this route/);
});
test('avoid warnings distinguish provider fallback, relaxed route, partial and applied choices',()=>{
 assert.equal(avoidNotice({avoidRequested:[],avoid:[]}), '');
 assert.equal(avoidNotice({avoidRequested:['toll'],avoid:['toll']}),'');
 assert.match(avoidNotice({avoidRequested:['toll'],avoid:[]}),/need live traffic service/);
 assert.match(avoidNotice({avoidRequested:['toll','ferry'],avoid:[],avoidRelaxed:true}),/may use tolls, ferries/);
 assert.match(avoidNotice({avoidRequested:['toll','ferry'],avoid:['toll']}),/may use ferries/);
 const route={duration:90,distance:200,avoidRequested:['toll'],avoid:[]};
 assert.match(preview({dest:{name:'Place'},route,avoid:['toll']}),/avoid-warning.*need live traffic service/);
});
test('traffic offers must retain and apply all requested avoid choices',()=>{
 assert.equal(sameAvoid(['ferry','toll'],['toll','ferry']),true);
 assert.equal(sameAvoid(['toll'],undefined),false);
 assert.equal(respectsAvoid({avoidRequested:['toll'],avoid:['toll']},['toll']),true);
 assert.equal(respectsAvoid({avoidRequested:['toll'],avoid:[],avoidRelaxed:true},['toll']),false);
 assert.equal(respectsAvoid({avoidRequested:['toll'],avoid:[]},['toll']),false);
 assert.equal(respectsAvoid({avoidRequested:[],avoid:[]},['toll']),false);
 assert.equal(respectsAvoid({},[]),true);
 assert.deepEqual(normalizeAvoid('toll'),[]);
});

import {savedRouteRows,routeTemplateControl,searchLive} from '../js/ui.js';
test('custom route templates retain stop order and rename without touching places or trip storage',()=>{
 const old=globalThis.localStorage,data=new Map();
 globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 try{
  const dest={id:'d',name:'Cafe',lat:39,lon:-94,sub:'Main St',hasStreet:true};
  const stops=[[39.1,-94.1],[39.2,-94.2]];
  assert.ok(places.saveNamed(dest,'Favorite cafe'));
  const first=places.saveRoute({name:'  Saturday  ',dest,stops,origin:[1,2]});
  assert.equal(first.name,'Saturday');
  assert.deepEqual(first.stops,stops);
  assert.equal('origin' in first,false);
  stops.reverse();dest.name='Elsewhere';
  assert.deepEqual(places.getSavedRoute(first.id).stops,[[39.1,-94.1],[39.2,-94.2]]);
  assert.equal(places.getSavedRoute(first.id).dest.name,'Cafe');
  const edited=places.saveRoute({id:first.id,name:'Sunday',dest,stops});
  assert.equal(edited.id,first.id);assert.equal(places.savedRoutes().length,1);
  assert.deepEqual(places.getSavedRoute(first.id).stops,stops);
  assert.equal(places.getSavedRoute(first.id).name,'Sunday');
  assert.equal(places.saved()[0].name,'Favorite cafe');
  assert.equal(places.removeSavedRoute(first.id),true);
  assert.equal(places.getSavedRoute(first.id),undefined);
  assert.equal(places.saved().length,1);
 }finally{globalThis.localStorage=old;}
});
test('custom route rejects invalid stops, stale IDs, and storage failures without dropping saved routes',()=>{
 const old=globalThis.localStorage,data=new Map();
 globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 try{
  const dest={name:'Cafe',lat:39,lon:-94};
  for(const stops of [null,[[91,0]],[[0,181]],[[0,NaN]],[[1,2,3]],Array(9).fill([0,0])])assert.equal(places.saveRoute({name:'Invalid',dest,stops}),null);
  assert.equal(places.saveRoute({name:' ',dest,stops:[]}),null);
  assert.equal(places.saveRoute({id:'missing',name:'Missing',dest,stops:[]}),null);
  for(let i=0;i<50;i++)assert.ok(places.saveRoute({name:'Trip '+i,dest,stops:[]}));
  assert.equal(places.saveRoute({name:'Too many',dest,stops:[]}),null);
  assert.equal(places.savedRoutes().length,50);
  const first=places.savedRoutes()[0];
  globalThis.localStorage.setItem=()=>{throw Error('quota')};
  assert.equal(places.saveRoute({...first,name:'New name'}),null);
  assert.equal(places.removeSavedRoute(first.id),false);
  assert.equal(places.getSavedRoute(first.id).name,first.name);
  data.set('roadlog.routes.v1',JSON.stringify([null,{id:'broken',name:'Bad',dest,stops:[[NaN,0]]},first]));
  assert.deepEqual(places.savedRoutes(),[first]);
 }finally{globalThis.localStorage=old;}
});
test('saved route controls escape user names and never offer stops when engine unavailable',()=>{
 const dest={name:'Cafe <test>',lat:39,lon:-94};
 const r={id:'abc"def',name:'<Weekend>',dest,stops:[[39,-94]]};
 assert.match(savedRouteRows([r]),/data-saved-route="abc&quot;def"/);
 assert.match(savedRouteRows([r]),/&lt;Weekend&gt;.*1 stop · Cafe &lt;test&gt;/);
 assert.match(routeTemplateControl(r),/Edit saved route · &lt;Weekend&gt;/);
 assert.match(searchHome({cats:[],saved:[],recent:[],tripsAt:()=>0,savedRoutes:[r]}),/Saved routes/);
 assert.doesNotMatch(searchLive({q:'Weekend',cats:[],items:[],savedRoutes:[r]}),/No places found/);
 const opts={dest,route:null,hist:null,demoHere:0};
 assert.doesNotMatch(preview(opts),/save-route/);
 assert.doesNotMatch(preview({...opts,stops:[],addingStop:true}),/save-route/);
 assert.match(preview({...opts,stops:[],routeTemplate:r}),/Edit saved route/);
});

test('saved route avoidance is independent of the general preference and legacy templates use the default',()=>{
 const old=globalThis.localStorage,data=new Map();
 globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 try{
  saveAvoid(['motorway']);
  const dest={name:'Cafe',lat:39,lon:-94};
  const saved=places.saveRoute({name:'No tolls',dest,stops:[],avoid:['toll','invalid','toll']});
  assert.deepEqual(places.getSavedRoute(saved.id).avoid,['toll']);
  assert.deepEqual(places.templateAvoid(saved,readAvoid()),['toll']);
  assert.deepEqual(toggleAvoid(saved.avoid,'ferry',false),['toll','ferry']);
  assert.deepEqual(readAvoid(),['motorway']);
  assert.deepEqual(places.templateAvoid({avoid:[]},readAvoid()),[]);
  const oldTemplate=places.saveRoute({name:'Old',dest,stops:[]});
  assert.deepEqual(places.templateAvoid(oldTemplate,readAvoid()),['motorway']);
  assert.match(preview({dest,stops:[],avoid:places.templateAvoid(saved,readAvoid()),routeTemplate:saved}),/data-avoid="toll" aria-pressed="true"/);
 }finally{globalThis.localStorage=old;}
});


import {renderSpeedLimit} from '../js/ui.js';
test('mapped speed sign has a non-color warning and resets its accessible description on end or unknown data',()=>{
 const mock=()=>{const classes=new Set(),attrs=new Map();return {classes,attrs,textContent:'',classList:{toggle:(name,on)=>on?classes.add(name):classes.delete(name)},setAttribute:(name,v)=>attrs.set(name,v)};};
 const sign=mock(),value=mock(),warning=mock(),el={sign,value,warning};
 renderSpeedLimit(el,35,false);
 assert.equal(value.textContent,'35');
 assert.equal(sign.attrs.get('aria-label'),'Mapped speed limit: 35 mph');
 assert.equal(warning.classes.has('hide'),true);
 renderSpeedLimit(el,35,true);
 assert.equal(sign.classes.has('over'),true);
 assert.equal(warning.classes.has('hide'),false);
 assert.equal(sign.attrs.get('aria-label'),'Over the mapped speed limit: 35 mph');
 renderSpeedLimit(el,35,false);
 assert.equal(sign.classes.has('over'),false);
 assert.equal(warning.classes.has('hide'),true);
 renderSpeedLimit(el,35,true);
 renderSpeedLimit(el,null,true); // unknown data must suppress even a stale warning
 assert.equal(value.textContent,'–');
 assert.equal(sign.classes.has('over'),false);
 assert.equal(warning.classes.has('hide'),true);
 assert.equal(sign.attrs.get('aria-label'),'Mapped speed limit unavailable');
 renderSpeedLimit(el,45,true);
 renderSpeedLimit(el); // endUi call: clear visual and accessible state
 assert.equal(value.textContent,'–');
 assert.equal(sign.classes.has('over'),false);
 assert.equal(warning.classes.has('hide'),true);
 assert.equal(sign.attrs.get('aria-label'),'Mapped speed limit unavailable');
});
test('route-confirmed road signs are visually anchored to the route line, not nearby roads',()=>{
 const route={coords:[[39,-94],[39.002,-94]],cum:[0,222.39]};
 const sign={lat:39.001,lon:-94.0001,source:'route',direction:'matches',atM:111.195};
 const point=roadSignMarkerPoint(sign,route);
 assert.ok(Math.abs(point[0]-39.001)<1e-9);assert.equal(point[1],-94);
 assert.deepEqual(roadSignMarkerPoint({...sign,source:'road'},route),[sign.lat,sign.lon]);
 assert.deepEqual(roadSignMarkerPoint({...sign,direction:'unknown'},route),[sign.lat,sign.lon]);
 assert.deepEqual(roadSignMarkerPoint({...sign,atM:300},route),[sign.lat,sign.lon]);
 assert.deepEqual(roadSignMarkerPoint({...sign,lon:-94.01},route),[sign.lat,-94.01]);
 assert.equal(roadSignMarkerPoint({...sign,lat:95},route),null);
 assert.deepEqual(roadSignMarkerPoint(sign,null),[sign.lat,sign.lon]);
});
test('lane guidance announces usable lane positions from the left instead of only visual highlights',()=>{
 const lanes=[{dirs:['left'],valid:false},{dirs:['straight'],valid:true},{dirs:['straight'],valid:false},{dirs:['right'],valid:true}];
 const html=laneRow(lanes);
 assert.match(html,/lanes 2, 4 of 4, counting from the left/);
 assert.equal((html.match(/class="lane ok"/g)||[]).length,2);
 assert.match(laneRow(lanes.slice(0,3)),/lane 2 of 3, counting from the left/);
 assert.equal(laneRow(lanes.map(l=>({...l,valid:false}))), '');
 assert.equal(laneRow(lanes.map(l=>({...l,valid:true}))), '');
});

test('route comparisons label fastest and shortest independently, with honest rounded time differences', async()=>{
 const {labelRoutes}=await import('../js/routing.js');
 const routes=[{durationS:600,distanceM:10000,summary:'Main & <Road>'},{durationS:749,distanceM:9000,summary:'Side Road'},{durationS:610,distanceM:11000}];
 const html=routeChoiceCards(labelRoutes({routes}).routes,1);
 assert.match(html,/Fastest/);assert.match(html,/Shortest/);
 assert.match(html,/data-route="1" role="radio" aria-checked="true"/);
 assert.match(html,/\+2 min vs fastest/);assert.match(html,/Same rounded ETA/);assert.match(html,/Main &amp; &lt;Road&gt;/);
 assert.equal(routeChoiceCards(routes.slice(0,1),0),'');
});
test('personal estimate communicates sample size, variation and non-live history',()=>{
 const sample={n:5,medianS:1500,lowS:1200,highS:1800,scope:'same_time'};
 const html=personalTripEstimate(sample);
 assert.match(html,/25 min/);assert.match(html,/20 min–30 min/);assert.match(html,/5 real trips/);assert.match(html,/not a live ETA/);
 assert.equal(personalTripEstimate({...sample,n:2}),'');assert.equal(personalTripEstimate(null),'');
});
test('place discovery is opt-in beyond quick categories and keeps all categories available',async()=>{
 const {CATEGORIES}=await import('../js/search.js');
 const html=discoveryCategories(CATEGORIES),more=html.indexOf('<details');
 assert.ok(html.indexOf('data-cat="fuel"')<more);assert.ok(html.indexOf('data-cat="parking"')<more);
 assert.ok(html.indexOf('data-cat="rest"')>more);assert.ok(html.indexOf('data-cat="hotel"')>more);
 for(const c of CATEGORIES)assert.equal(html.split('data-cat="'+c.id+'"').length,2);
 const search=searchHome({cats:CATEGORIES,saved:[],recent:[],tripsAt:()=>0});
 assert.match(search,/Privacy &amp; map data/);assert.match(search,/sent to map and routing services/);
});

import {previewPlan,reversedPreview,routeEnd,routeModeControls,atPlannedStart,routePlanMatches} from '../js/ui.js';
test('route planner reverses fixed endpoints and ordered stops without mutating the original',()=>{
 const start={ll:[39,-94],name:'Home',real:true}, dest={lat:39.03,lon:-94.01,name:'Work'}, stops=[[39.01,-94],[39.02,-94]];
 const reverse=reversedPreview(start,dest,stops);
 assert.deepEqual(reverse.origin,{ll:[39.03,-94.01],name:'Work',fixed:true});
 assert.deepEqual(reverse.dest,{lat:39,lon:-94,name:'Home'});
 assert.deepEqual(reverse.stops,[[39.02,-94],[39.01,-94]]);
 assert.deepEqual(stops,[[39.01,-94],[39.02,-94]]);
 assert.equal(atPlannedStart(reverse.origin,{lat:39,lon:-94}),false);
 assert.equal(atPlannedStart(reverse.origin,{lat:39.03,lon:-94.01}),true);
 assert.equal(atPlannedStart(reverse.origin,null),false);
});
test('round trip keeps turnaround as a required waypoint and the actual arrival target is the original start',()=>{
 const start={ll:[39,-94],name:'Home'}, dest={lat:39.03,lon:-94.01,name:'Work'}, stops=[[39.01,-94]];
 const plan=previewPlan(start,dest,stops,true);
 assert.deepEqual(plan,{origin:[39,-94],destination:[39,-94],stops:[[39.01,-94],[39.03,-94.01]],roundTrip:true});
 const end=routeEnd(start,dest,true);
 assert.deepEqual([end.lat,end.lon],start.ll);
 assert.match(end.sub,/Work/);
 const returned={origin:plan.origin,destination:plan.destination,routes:[{stops:plan.stops,roundTrip:true}]};
 assert.equal(routePlanMatches(plan,returned),true);
 assert.equal(routePlanMatches(plan,{...returned,destination:[dest.lat,dest.lon]}),false);
 assert.equal(routePlanMatches(plan,{...returned,routes:[{stops,roundTrip:true}]}),false);
 assert.equal(routePlanMatches(plan,{...returned,routes:[{stops:plan.stops}]}),false);
 assert.throws(()=>previewPlan(start,dest,Array(8).fill(stops[0]),true),e=>e.code==='too_many_stops');
 assert.deepEqual(routeEnd(start,dest,false),dest);
});
test('round and reverse controls obey stop limits, fixed origin and map-selection state',()=>{
 const stops=Array(8).fill([39,-94]);
 assert.match(routeModeControls({stops}),/aria-pressed="false" disabled/);
 assert.match(routeModeControls({roundTrip:true,stops:stops.slice(0,7),fixed:true,originName:'<start>',hasGps:true}),/aria-pressed="true"/);
 assert.match(routeModeControls({roundTrip:true}),/data-act="reverse-route" type="button" disabled/);
 assert.match(routeModeControls({fixed:true,originName:'<start>',hasGps:true}),/&lt;start&gt;.*use-current-start/);
 assert.match(stopEditor(stops.slice(0,7),false,7),/Stops \(7\/7\).*data-act="stop-add" disabled/);
 assert.match(routeModeControls({addingStop:true}),/data-act="reverse-route" type="button" disabled/);
});
test('round trip templates retain their mode and stop limit, old templates remain one-way',()=>{
 const storage=new Map(),old=globalThis.localStorage;
 globalThis.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
 try{
   const dest={name:'Work',lat:39,lon:-94},stops=Array(7).fill([39.01,-94]);
   const loop=places.saveRoute({name:'Loop',dest,stops,roundTrip:true,avoid:['toll']});
   assert.equal(places.getSavedRoute(loop.id).roundTrip,true);
   assert.deepEqual(places.getSavedRoute(loop.id).stops,stops);
   assert.equal(places.saveRoute({name:'Too many',dest,stops:[...stops,[39.02,-94]],roundTrip:true}),null);
   const normal=places.saveRoute({name:'Normal',dest,stops});
   assert.equal(places.getSavedRoute(normal.id).roundTrip,undefined);
   const updated=places.saveRoute({...loop,roundTrip:false});
   assert.equal(updated.roundTrip,undefined);
 }finally{globalThis.localStorage=old;}
});

test('mocked out-and-back provider route navigates from start through turnaround and only then arrives at start',async()=>{
 const {planRoutes}=await import('../js/routing.js'), {SERVICES}=await import('../js/config.js');
 const {createNavigator}=await import('../js/nav/progress.js'), {createSim}=await import('../js/sim.js');
 const {remainingStops}=await import('../js/reroute.js');
 const oldFetch=globalThis.fetch,oldToken=SERVICES.mapbox.token;
 const P=k=>[-94,39+k/111195], start={ll:[39,-94]}, dest={name:'Turnaround',lat:39+2000/111195,lon:-94};
 const raw={distance:4000,duration:400,geometry:{coordinates:[P(0),P(1000),P(2000),P(1000),P(0)]},legs:[
   {steps:[{maneuver:{type:'depart',location:P(0)},distance:2000,duration:200},{maneuver:{type:'arrive',location:P(2000)}}]},
   {steps:[{maneuver:{type:'depart',location:P(2000)},distance:2000,duration:200},{maneuver:{type:'arrive',location:P(0)}}]}
 ]};
 let sim;
 try{
   SERVICES.mapbox.token='';let calls=0;
   globalThis.fetch=async()=>{calls++;return {ok:true,status:200,json:async()=>({code:'Ok',routes:[raw]})};};
   const plan=previewPlan(start,dest,[],true), set=await planRoutes(plan,{alternatives:false});
   assert.equal(calls,1);assert.equal(routePlanMatches(plan,set),true);
   const r=set.routes[0],nav=createNavigator(r);
   let state,first,passed=false;
   sim=createSim(r,fix=>{state=nav.update(fix,fix.t);first??=state;if(state.stopsPassed>0)passed=true;},12);
   sim.start();sim.stop();
   assert.equal(first.arrived,false);assert.deepEqual(remainingStops(r,first),plan.stops);
   for(let i=0;i<100&&!state.arrived;i++)sim.step();
   assert.equal(passed,true);assert.equal(state.arrived,true);assert.ok(state.alongM>3900);
   assert.deepEqual(remainingStops(r,state),[]);
   assert.deepEqual([routeEnd(start,dest,true).lat,routeEnd(start,dest,true).lon],start.ll);
 }finally{sim?.stop();globalThis.fetch=oldFetch;SERVICES.mapbox.token=oldToken;}
});
import {TRAFFIC_MAX_AGE_MS,trafficFresh,trafficDataAge,trafficAheadText,drivingTrafficView,trafficOfferText,trafficResponseMatches} from '../js/ui.js';
test('traffic freshness is anchored to provider receipt or matching refresh and never invented',()=>{
 const now=1000000,route={liveTraffic:{at:now-15000,alongM:100,traffic:[]}};
 assert.equal(trafficDataAge(route,60,now-200000,now),15000);
 assert.equal(trafficDataAge(route,20,now-200000,now),200000);
 assert.equal(trafficDataAge(route,20,null,now),null);
 assert.equal(trafficDataAge(route,20,now+1,now),null);
 assert.equal(trafficFresh(null),false);
 assert.equal(trafficFresh(TRAFFIC_MAX_AGE_MS-1),true);
 assert.equal(trafficFresh(TRAFFIC_MAX_AGE_MS),false);
});
test('expired traffic cannot claim a current delay or keep current map colors',()=>{
 const route={trafficAware:true,durationS:600,durationTypicalS:480,trafficDelayS:120,traffic:[{level:'heavy',fromM:0,toM:100}]};
 const state={gps:'ok',routeState:'on_route',alongM:0},data={available:true,delayS:120,segments:[{level:'heavy',fromM:0,toM:100}]};
 const fresh=drivingTrafficView({route,state,data,ageMs:120000,ready:true});
 assert.equal(fresh.colors,true);assert.match(fresh.label,/\+2 min.*Heavy traffic ahead now/);
 const stale=drivingTrafficView({route,state,data,ageMs:TRAFFIC_MAX_AGE_MS,ready:true});
 assert.deepEqual(stale,{label:'Traffic data 6 min old · ETA is an older estimate',legend:'',colors:false});
 assert.doesNotMatch(trafficPreview(route,TRAFFIC_MAX_AGE_MS),/Live traffic \(Mapbox\)|traffic-legend/);
 assert.match(trafficPreview(route,null),/age unknown/);
 assert.match(drivingTrafficView({route:{trafficAware:false},ready:true}).label,/without live traffic/);
 const paused=drivingTrafficView({route,state:{gps:'weak'},ageMs:100,ready:false});
 assert.match(paused.label,/position paused/);assert.doesNotMatch(paused.label,/traffic estimate/);
 assert.equal(drivingTrafficView({route,state,data,demo:true,ageMs:0,ready:true}).colors,false);
});
test('congestion ahead only describes actual known heavy or severe runs',()=>{
 assert.equal(trafficAheadText([{level:'unknown',fromM:0,toM:100}]),'');
 assert.equal(trafficAheadText([{level:'heavy',fromM:0,toM:100}]),'Heavy traffic ahead now');
 assert.match(trafficAheadText([{level:'severe',fromM:500,toM:800},{level:'heavy',fromM:200,toM:300}]),/^Heavy traffic in /);
 assert.equal(trafficAheadText([{level:'severe',fromM:-10,toM:50},{level:'heavy',fromM:100,toM:80}]),'');
});
test('alternatives must preserve endpoints and stops, and cannot use stale estimated savings',()=>{
 const origin=[39,-94],destination=[39.04,-94],stops=[[39.02,-94]];
 const route={trafficAware:true,stops,durationS:480};
 const set={trafficAware:true,origin,destination,routes:[route]};
 assert.equal(trafficResponseMatches(set,origin,destination,stops),true);
 assert.equal(trafficResponseMatches({...set,destination:origin},origin,destination,stops),false);
 assert.equal(trafficResponseMatches({...set,routes:[{...route,stops:[]}]},origin,destination,stops),false);
 assert.equal(trafficResponseMatches({...set,trafficAware:false},origin,destination,stops),false);
 assert.equal(trafficResponseMatches({...set,origin:undefined},origin,destination,stops),false);
 const offer={savingS:180,currentS:660,route,comparedWith:'estimate'};
 assert.match(trafficOfferText(offer,20),/3 min vs previous estimate.*11 min → 8 min/);
 assert.equal(trafficOfferText(offer,TRAFFIC_MAX_AGE_MS),'');
 assert.match(trafficOfferText({...offer,comparedWith:'fresh'},TRAFFIC_MAX_AGE_MS),/3 min · 11 min → 8 min/);
 assert.equal(trafficOfferText({...offer,savingS:10}),'');
});
test('map removes stale congestion without removing navigation geometry and restores it when fresh',async()=>{
 const {createMapView}=await import('../js/mapview.js');
 const oldL=globalThis.L,oldWindow=globalThis.window;
 const active=new Set();
 const map={setView(){return this;},hasLayer:x=>active.has(x),removeLayer:x=>active.delete(x)};
 const layer=(points,opts)=>({points,opts:{...opts},addTo(m){active.add(this);return this;},setStyle(s){Object.assign(this.opts,s);return this;},setLatLngs(p){this.points=p;return this;}});
 globalThis.window={};globalThis.L={map:()=>map,tileLayer:()=>layer([],{}),divIcon:()=>({}),polyline:layer};
 try{
   const mv=createMapView({classList:{add(){}}});
   const route={trafficAware:true,coords:[[39,-94],[39.001,-94]],cum:[0,100],traffic:[{level:'heavy',fromM:0,toM:100}]};
   mv.drawRoute(route);
   const hasColor=color=>[...active].some(x=>x.opts.color===color);
   assert.equal(hasColor('#d94e34'),true);
   mv.setTrafficPresentation(route,false,10);
   assert.equal(hasColor('#d94e34'),false);assert.equal(hasColor('#2f6fed'),true);
   mv.setProgress(route,0,[39.0001,-94],10);
   assert.equal(hasColor('#d94e34'),false);
   mv.setTrafficPresentation(route,true,10);
   assert.equal(hasColor('#d94e34'),true);assert.equal(hasColor('#8a97a7'),true);
 }finally{globalThis.L=oldL;globalThis.window=oldWindow;}
});

import {reportInteractionMode, reportCanCommit} from '../js/ui.js';
test('report role requires passenger during navigation and fresh observed movement',()=>{
 assert.equal(reportInteractionMode({},null),'passenger');
 assert.equal(reportInteractionMode({}, {speed:0}),'passenger');
 assert.equal(reportInteractionMode(null, {speed:1}),'passenger');
 assert.equal(reportInteractionMode(null, {speed:0}),'parked-or-passenger');
 assert.equal(reportInteractionMode(null,null),'parked-or-passenger');
 assert.equal(reportInteractionMode({demo:true},{speed:0}),'demo');
});
test('report and vote role acknowledgement is per interaction and invalidated by changing mode',()=>{
 const ready={mode:'passenger',acknowledgedMode:'passenger',acknowledged:true,selected:'crash'};
 assert.equal(reportCanCommit(ready),true);
 for(const change of [{mode:'parked-or-passenger'},{mode:'demo',acknowledgedMode:'demo'},{acknowledged:false},{acknowledgedMode:''},{selected:null},{selected:''}]) assert.equal(reportCanCommit({...ready,...change}),false);
 assert.equal(reportCanCommit({...ready,mode:'parked-or-passenger',acknowledgedMode:'parked-or-passenger'}),true);
});

import {createDriveCamera, followDriveCamera} from '../js/mapview.js';
test('driving camera uses Claude zoom with real-time smoothing even for fast demo fixes',()=>{
 const c=createDriveCamera(), state={gps:'ok',fixAccepted:true,routeState:'on_route',step:{type:'continue',mod:'straight'},toManeuverM:1000};
 const fix={speed:32,t:0}, live={currentMs:5}, route={geometry:[[39,-94],[39.1,-94]]};
 assert.equal(c.update(state,fix,live,route,0),17);
 for(let i=1;i<=6;i++){fix.t+=12000;assert.equal(c.update(state,fix,live,route,i*1000),17-i*.5);}
 const turn={...state,step:{type:'turn',mod:'right'},toManeuverM:120};
 for(let i=7;i<=13;i++)assert.equal(c.update(turn,fix,live,route,i*1000),14+(i-6)*.5);
 assert.equal(c.zoom,17.5);
 assert.equal(c.update({...turn,gps:'lost'},fix,live,route,14000),17.5);
 assert.equal(c.update({...turn,fixAccepted:false},fix,live,route,15000),17.5);
 assert.equal(c.update(state,fix,live,route,60000),17,'recovery must not jump');
 assert.equal(c.update(state,fix,live,route,59000),17,'out-of-order clock ignored');
 assert.equal(createDriveCamera().zoom,17,'another drive has independent camera');
});
test('camera ignores off-route maneuver and forwards fractional zoom to the map',()=>{
 const c=createDriveCamera(), s={gps:'ok',fixAccepted:true,routeState:'off_route',step:{type:'turn'},toManeuverM:10};
 const fix={speed:32};
 c.update(s,fix,{},null,0);
 assert.equal(c.update(s,fix,{},null,1000),16.5);
 const calls=[], map={getZoom:()=>16,setView:(...a)=>calls.push(['zoom',...a]),panTo:(...a)=>calls.push(['pan',...a])};
 followDriveCamera(map,[39,-94],16.5);
 followDriveCamera(map,[39,-94],16,false);
 followDriveCamera(map,null,17);
 assert.deepEqual(calls,[['zoom',[39,-94],16.5,{animate:true}],['pan',[39,-94],{animate:false,duration:.5}]]);
});

import {createSim} from '../js/sim.js';
import {createNavigator} from '../js/nav/progress.js';
import {cumulative} from '../js/geo.js';
test('demo route feeds accepted navigator maneuvers into the web camera without abrupt zoom',()=>{
 const geometry=Array.from({length:51},(_,i)=>[39+i*100/111195,-94]), cum=cumulative(geometry);
 const route={geometry,coords:geometry,cum,distanceM:cum.at(-1),durationS:180,steps:[
  {type:'depart',at:0,dist:3500,dur:110},
  {type:'turn',mod:'right',at:cum[35],dist:1500,dur:90},
  {type:'arrive',at:cum.at(-1)}]};
 const nav=createNavigator(route), cam=createDriveCamera(), output=[];
 let t=0;
 const sim=createSim(route,fix=>{
   const st=nav.update(fix,fix.t);
   output.push({zoom:cam.update(st,fix,{},route,t),distance:st.toManeuverM,type:st.step?.type,accepted:st.fixAccepted});
   t+=1000;
 },4);
 for(let i=0;i<90;i++)sim.step();
 assert.ok(output.filter(x=>x.accepted).length>40);
 assert.ok(output.some(x=>x.distance>1000&&x.zoom<15),'highway zooms out');
 assert.ok(output.some(x=>x.type==='turn'&&x.distance<150&&x.zoom>=16.5),'closes in as turn approaches');
 for(let i=1;i<output.length;i++)assert.ok(Math.abs(output[i].zoom-output[i-1].zoom)<=.501,'no abrupt zoom');
});

import {createDriveGlide} from '../js/mapview.js';
function glideHarness() {
  let time=10000, next=0, active=true;
  const frames=new Map(), draws=[];
  const anim=createDriveGlide({draw:p=>draws.push(p),now:()=>time,
    request:cb=>{frames.set(++next,cb);return next;},cancel:id=>frames.delete(id),active:()=>active});
  const advance=ms=>{time+=ms;const pending=[...frames.values()];frames.clear();for(const cb of pending)cb();};
  return {anim,frames,draws,advance,hide:()=>{active=false;}};
}
const glideRoute={geometry:[[39,-94],[39.01,-94]],cumM:[0,1000]};
const glideFix={lat:39.001,lon:-94,t:12345,acc:5,speed:20};
const glideState={fixAccepted:true,gps:'ok',routeState:'on_route',alongM:100,fixAgeMs:0,snapped:[39.001,-94]};
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8, String(actual)+' != '+expected);
test('web glide draws between fixes, stops after one source second, and never mutates a GPS fix or NavState',()=>{
  const h=glideHarness();h.anim.setRoute(glideRoute);
  const state=structuredClone(glideState),fix=structuredClone(glideFix);
  near(h.anim.update(state,fix,20,state.snapped)[0],39.001);
  assert.equal(h.frames.size,1);
  h.advance(500);near(h.draws.at(-1)[0],39.0011);
  h.advance(700);near(h.draws.at(-1)[0],39.0012);
  assert.equal(h.frames.size,0);
  h.advance(5000);assert.equal(h.draws.length,2);
  assert.deepEqual(state,glideState);assert.deepEqual(fix,glideFix);
});
test('web glide keeps the old display fallback for uncertain, off-route, weak, rejected and poor-match fixes',()=>{
  const h=glideHarness();h.anim.setRoute(glideRoute);
  for(const changes of [{routeState:'off_route'},{routeState:'uncertain'},{gps:'weak'},{gps:'lost'},{fixAccepted:false},{alongM:null},{fixAgeMs:1000}]){
    h.anim.update(glideState,glideFix,20,glideState.snapped);
    const stale=[...h.frames.values()][0],state={...glideState,...changes},fallback=state.snapped;
    assert.equal(h.anim.update(state,glideFix,20,fallback),fallback);
    stale();assert.equal(h.frames.size,0);assert.equal(h.draws.length,0);
  }
  const raw=[glideFix.lat,glideFix.lon]; // different reference: selector declined to snap
  assert.equal(h.anim.update(glideState,glideFix,20,raw),raw);
  assert.equal(h.frames.size,0);
});
test('web glide cancels queued frames on reroute, end, and hidden drive; a new route starts independently',()=>{
  const h=glideHarness();h.anim.setRoute(glideRoute);
  h.anim.update(glideState,glideFix,20,glideState.snapped);
  const old=[...h.frames.values()][0];
  h.anim.setRoute({geometry:[[40,-95],[40.01,-95]],cumM:[0,1000]});
  const state={...glideState,snapped:[40.001,-95]};
  near(h.anim.update(state,glideFix,20,state.snapped)[0],40.001);
  old();assert.equal(h.frames.size,1);
  h.advance(300);near(h.draws.at(-1)[0],40.00106);
  const pending=[...h.frames.values()][0];h.anim.stop();pending();
  assert.equal(h.frames.size,0);assert.equal(h.draws.length,1);
  h.anim.update(state,glideFix,20,state.snapped);h.hide();h.advance(200);
  assert.equal(h.frames.size,0);assert.equal(h.draws.length,1);
});
test('web glide bounds a demo at 4x and accounts for navigator-adjusted fix age, including clock skew',()=>{
  const h=glideHarness();h.anim.setRoute(glideRoute);
  const young={...glideState,fixAgeMs:200};
  near(h.anim.update(young,{...glideFix,t:999999999},20,young.snapped,4)[0],39.00104);
  h.advance(100);near(h.draws.at(-1)[0],39.00112);
  h.advance(150);near(h.draws.at(-1)[0],39.0012);
  assert.equal(h.frames.size,0);
});
test('web glide requires no animation loop when stopped or at route end',()=>{
  const h=glideHarness();h.anim.setRoute(glideRoute);
  near(h.anim.update(glideState,glideFix,0,glideState.snapped)[0],39.001);
  assert.equal(h.frames.size,0);
  const end={...glideState,alongM:1000,snapped:[39.01,-94]};
  near(h.anim.update(end,glideFix,30,end.snapped)[0],39.01);
  assert.equal(h.frames.size,0);
});
test('web glide consumes normalized navigator route and the established marker selector',async()=>{
  const nav=createNavigator({geometry:glideRoute.geometry,steps:[],distanceM:1112,durationS:100});
  const fix={...glideFix,t:100000};
  const state=nav.update(fix,fix.t);
  const {markerPosition}=await import('../js/nav/display.js');
  const fallback=driveMarkerPoint(state,fix,null,markerPosition);
  assert.equal(fallback,state.snapped);
  const h=glideHarness();h.anim.setRoute(nav.route);
  const p=h.anim.update(state,fix,20,fallback);
  near(p[0],fallback[0]);
  assert.equal(h.frames.size,1);h.advance(500);
  assert.ok(h.draws.at(-1)[0]>p[0]);
  assert.equal(nav.update(null,fix.t+500).alongM,state.alongM);
});

import {normalizeTheme,resolveTheme,readTheme,saveTheme,THEME_KEY} from '../js/ui.js';
import {nightPaint,applyVectorTheme} from '../js/mapstyle.js';
test('automatic appearance follows local hour; explicit choices override it',()=>{
  for(const [hour,mode] of [[0,'night'],[6,'night'],[7,'day'],[18,'day'],[19,'night'],[23,'night']]){
    assert.equal(resolveTheme('auto',hour),mode);
    assert.equal(resolveTheme('day',hour),'day');assert.equal(resolveTheme('night',hour),'night');
  }
  assert.equal(normalizeTheme('invalid'),'auto');
});
test('appearance preference survives reload and handles blocked storage',()=>{
  const m=new Map(),storage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
  assert.equal(readTheme(storage),'auto');assert.equal(saveTheme('night',storage),'night');
  assert.equal(m.get(THEME_KEY),'night');assert.equal(readTheme(storage),'night');
  assert.equal(saveTheme('invalid',storage),'auto');
  assert.equal(readTheme(null),'auto');assert.equal(saveTheme('day',null),'day');
});
test('vector theme changes only paint colors and restores original day paint',()=>{
  const style={layers:[{id:'land',type:'background',paint:{'background-color':'#eee'}},
    {id:'water',type:'fill',paint:{'fill-color':['get','color'],'fill-opacity':.7}},
    {id:'highway_motorway_inner',type:'line',paint:{'line-width':4,'line-color':'#abc'}},
    {id:'city',type:'symbol',layout:{'text-field':['get','name']},paint:{'text-color':'#222'}},
    {id:'missing',type:'line',paint:{'line-color':'#eee'}}]};
  const before=JSON.stringify(style),set=[];
  const gl={getLayer:id=>id!=='missing',setPaintProperty:(...args)=>set.push(args)};
  applyVectorTheme(gl,style,'night');assert.ok(set.some(x=>x[0]==='water'&&x[2]===nightPaint(style.layers[1])['fill-color']));
  assert.ok(set.every(x=>!['line-width','fill-opacity'].includes(x[1])&&x[0]!=='missing'));
  set.length=0;applyVectorTheme(gl,style,'day');
  assert.deepEqual(set.find(x=>x[0]==='water'),['water','fill-color',['get','color']]);
  assert.deepEqual(set.find(x=>x[0]==='city'&&x[1]==='text-halo-color'),['city','text-halo-color',null]);
  assert.equal(JSON.stringify(style),before);
});

test('drive startup reuses the selected map paths, removes alternatives and demo traffic',async()=>{
 const {createMapView}=await import('../js/mapview.js');
 const oldL=globalThis.L,oldWindow=globalThis.window;
 const active=new Set(); let created=0;
 const map={setView(){return this;},hasLayer:x=>active.has(x),removeLayer:x=>active.delete(x)};
 const layer=(points,opts)=>({points,opts:{...opts},addTo(){active.add(this);return this;},on(){return this;},setStyle(s){Object.assign(this.opts,s);return this;},setLatLngs(p){this.points=p;return this;}});
 globalThis.window={};globalThis.L={map:()=>map,tileLayer:()=>layer([],{}),divIcon:()=>({}),polyline:(p,o)=>{created++;return layer(p,o);}};
 try {
   const mv=createMapView({classList:{add(){}}});
   const coords=[[39,-94],[39.001,-94]],r={geometry:coords,coords,cum:[0,100],trafficAware:true,traffic:[{level:'heavy',fromM:0,toM:100}]};
   const other=[[39,-94],[39.001,-94.001]],alt={...r,geometry:other,coords:other};
   mv.drawRoutes([alt,r],1,()=>{});
   const casing=[...active].find(x=>x.opts.color==='#0b1f4d'), line=[...active].find(x=>x.opts.color==='#8a97a7');
   const before=created;
   mv.beginDrive(r,false);
   assert.equal(created,before,'no replacement polylines at demo startup');
   assert.equal(active.size,3,'only raster, casing and selected route remain');
   assert.ok(active.has(casing));assert.ok(active.has(line));assert.equal(line.opts.color,'#2f6fed');
   mv.setProgress(r,0,[39.0005,-94],50);
   assert.deepEqual(line.points,[[39.0005,-94],[39.001,-94]]);
   mv.beginDrive(r,false);
   assert.ok(!active.has(line),'a separately started drive restores the full path');
   mv.drawRoutes([r],0,()=>{});
   const beforeReal=created;
   mv.beginDrive(r,true);
   assert.equal(created,beforeReal,'fresh real traffic is reused');
   assert.ok([...active].some(x=>x.opts.color==='#d94e34'));
   mv.drawRoutes([r],0,()=>{});
   mv.beginDrive(alt,false);
   assert.ok([...active].some(x=>x.opts.color==='#2f6fed'&&x.points===alt.coords));
 } finally{globalThis.L=oldL;globalThis.window=oldWindow;}
});

import {reportFabLayout} from '../js/ui.js';
test('report control stays above short sheets, clears the sign legend, and hides with tall planners',()=>{
 const viewportHeight=844;
 const state={driving:false,viewportHeight};
 assert.deepEqual(reportFabLayout({...state,sheetHeight:0}),{visible:true,bottom:'',legendBottom:''});
 assert.deepEqual(reportFabLayout({...state,sheetHeight:105,showLegend:true}),{visible:true,bottom:'119px',legendBottom:'177px'});
 assert.deepEqual(reportFabLayout({...state,sheetHeight:500,showLegend:true}),{visible:true,bottom:'514px',legendBottom:'572px'});
 assert.equal(reportFabLayout({...state,sheetHeight:709,showLegend:false}).visible,false);
 assert.equal(reportFabLayout({...state,sheetHeight:510,showLegend:true}).legendBottom,'522px');
 assert.deepEqual(reportFabLayout({...state,driving:true,sheetHeight:709}),{visible:true,bottom:'',legendBottom:''});
});

test('saved-place identity keeps adjacent provider locations separate and an ambiguous pin does not overwrite either',()=>{
  const previous=globalThis.localStorage, data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  try {
    const a={id:'osm:A',name:'Cafe',lat:39,lon:-94,sub:'10 Main St',hasStreet:true};
    const b={id:'osm:B',name:'Bakery',lat:39.00005,lon:-94,sub:'12 Main St',hasStreet:true};
    const pin={name:'Dropped pin',lat:39.000025,lon:-94};
    assert.equal(places.samePlace(a,b),false);
    assert.ok(places.saveNamed(a,'Coffee'));assert.ok(places.saveNamed(b,'Bread'));
    assert.equal(places.findSaved(pin),undefined);
    assert.ok(places.saveNamed(pin,'Meet here'));assert.equal(places.saved().length,3);
    assert.ok(places.saveNamed({...a,sub:'Lenexa',hasStreet:false},'Coffee again'));
    assert.equal(places.findSaved(a).sub,'10 Main St');
    assert.equal(places.findSaved(b).name,'Bread');
    assert.ok(places.removeSaved(pin));assert.equal(places.saved().length,2);
    assert.equal(places.removeSaved(pin),false);
    assert.ok(places.removeSaved(a));assert.equal(places.saved()[0].id,b.id);
  } finally {globalThis.localStorage=previous;}
});
test('saving an anonymous pin near a single saved place retains the provider ID and known street',()=>{
  const previous=globalThis.localStorage, data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  try {
    const a={id:'osm:A',name:'Cafe',lat:39,lon:-94,sub:'10 Main St',hasStreet:true};
    const p={name:'Dropped pin',lat:39.00002,lon:-94,sub:'Lenexa',hasStreet:false};
    assert.ok(places.saveNamed(a,'Favorite'));
    const draft=places.withSavedAddress(p,places.findSaved(p));
    assert.equal(placeAddress(draft),'10 Main St');assert.equal(draft.hasStreet,true);
    assert.ok(places.saveNamed(p,'Coffee'));
    assert.equal(places.saved().length,1);
    assert.equal(places.saved()[0].id,a.id);assert.equal(places.saved()[0].sub,a.sub);
    assert.equal(places.saved()[0].name,'Coffee');
  } finally {globalThis.localStorage=previous;}
});
test('full saved-place storage refuses new entries without evicting old ones and still permits rename',()=>{
  const previous=globalThis.localStorage, data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  try {
    for(let i=0;i<50;i++)assert.ok(places.saveNamed({id:'p'+i,name:'Place '+i,lat:39+i*.001,lon:-94},'Place '+i));
    const before=data.get('roadlog.saved');
    assert.equal(places.saveNamed({id:'new',name:'New',lat:40,lon:-94},'New'),false);
    assert.equal(data.get('roadlog.saved'),before);
    const first=places.saved().at(-1);assert.ok(places.saveNamed(first,'Renamed'));
    assert.equal(places.saved().length,50);assert.equal(places.findSaved(first).name,'Renamed');
  } finally {globalThis.localStorage=previous;}
});
test('malformed or unreadable saved data is not overwritten; invalid rows are skipped without deleting them',()=>{
  const previous=globalThis.localStorage, data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const p={id:'a',name:'Cafe',lat:39,lon:-94};
  try {
    data.set('roadlog.saved','{malformed');
    assert.deepEqual(places.saved(),[]);
    assert.equal(places.saveNamed(p,'New'),false);
    assert.equal(data.get('roadlog.saved'),'{malformed');
    globalThis.localStorage.getItem=()=>{throw new Error('blocked')};
    assert.equal(places.saveNamed(p,'New'),false);
    globalThis.localStorage.getItem=k=>data.get(k)??null;
    data.set('roadlog.saved',JSON.stringify([null,{name:'Invalid'},p]));
    assert.deepEqual(places.saved(),[p]);
    assert.ok(places.saveNamed(p,'Renamed'));
    assert.deepEqual(JSON.parse(data.get('roadlog.saved')).slice(1),[null,{name:'Invalid'}]);
    globalThis.localStorage.setItem=()=>{throw new Error('quota')};
    assert.equal(places.removeSaved(p),false);
    assert.equal(places.findSaved(p).name,'Renamed');
  } finally {globalThis.localStorage=previous;}
});
test('locality-only saved places explicitly indicate an unresolved street in all search rows',()=>{
  const p={name:'Cafe',sub:'Lenexa, KS',lat:39,lon:-94,hasStreet:false};
  assert.equal(placeAddress(p),'Lenexa, KS · Street address unavailable');
  assert.match(searchHome({cats:[],saved:[p],recent:[],tripsAt:()=>0}),/Street address unavailable/);
  assert.match(searchLive({q:'Cafe',cats:[],saved:[p],items:[],visits:()=>0}),/Street address unavailable/);
  assert.equal(placeAddress({...p,sub:'10 Main St',hasStreet:true}),'10 Main St');
});
