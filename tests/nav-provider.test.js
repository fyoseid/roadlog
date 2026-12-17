import test from 'node:test';
import assert from 'node:assert/strict';
import {provider} from '../js/nav/provider.js';
import {SERVICES as __S} from '../js/config.js';
// These tests check the no-traffic (OSRM) path; traffic tests set a token themselves.
__S.mapbox.token = '';

const rawRoute = {
 distance:222,duration:60,bounds:[-94,38,-94,38.002],
 geometry:{coordinates:[[-94,38],[-94,38.001],[-94,38.002]]},
 legs:[{summary:'Test Road',steps:[
  {name:'Test Road',ref:'',distance:111,duration:30,maneuver:{type:'depart',location:[-94,38],bearing_after:0}},
  {name:'Second Road',distance:111,duration:30,maneuver:{type:'turn',modifier:'right',location:[-94,38.001],bearing_after:90}},
  {name:'',distance:0,duration:0,maneuver:{type:'arrive',location:[-94,38.002]}}
 ]}]
};

test('converts OSRM response to provider-neutral RouteSet and legacy aliases',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>({ok:true,json:async()=>({code:'Ok',routes:[rawRoute,rawRoute]})});
 try{
  const set=await provider.route({origin:[38,-94],destination:[38.002,-94],alternatives:true});
  assert.equal(set.routes.length,2);
  const r=set.routes[0];
  assert.equal(r.provider,'osrm');
  assert.equal(r.trafficAware,false);
  assert.deepEqual(r.geometry[0],[38,-94]);
  assert.equal(r.cumM.length,r.geometry.length);
  assert.equal(r.steps[1].type,'turn');
  assert.equal(r.steps[1].modifier,'right');
  assert.equal(r.steps[1].at,r.steps[1].atM);
  assert.equal(r.distance,r.distanceM);
  assert.deepEqual(r.bounds,[[38,-94],[38.002,-94]]);
 } finally {globalThis.fetch=original;}
});

test('maps no-route response to the documented error code',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>({ok:true,json:async()=>({code:'NoRoute',routes:[]})});
 try{await assert.rejects(provider.route({origin:[38,-94],destination:[38.002,-94]}),e=>e.code==='no_route');}
 finally{globalThis.fetch=original;}
});

test('keeps maneuver positions in route traversal order on a double-back geometry',async()=>{
 const original=globalThis.fetch;
 const doubled={distance:500,duration:100,geometry:{coordinates:[[-94,38],[-94.001,38],[-94,38]]},
  legs:[{steps:[
   {distance:100,duration:20,maneuver:{type:'depart',location:[-94,38]}},
   {distance:200,duration:40,maneuver:{type:'turn',location:[-94.001,38]}},
   {distance:200,duration:40,maneuver:{type:'turn',location:[-94,38]}}
  ]}]};
 globalThis.fetch=async()=>({ok:true,json:async()=>({code:'Ok',routes:[doubled]})});
 try{const set=await provider.route({origin:[38,-94],destination:[38,-94],alternatives:false});const ats=set.routes[0].steps.map(s=>s.atM);assert.equal(ats[0],0,'departure must be anchored at the route origin');assert.ok(ats.every((v,i)=>i===0||v>=ats[i-1]));assert.ok(ats[1]>ats[0]);assert.ok(ats[2]>ats[1]);}
 finally{globalThis.fetch=original;}
});
test('maps unrecognized maneuver types to a supported contract type',async()=>{
 const original=globalThis.fetch;
 const unknown={...rawRoute,legs:[{steps:[{distance:1,duration:1,maneuver:{type:'use lane',location:[-94,38]}}]}]};
 globalThis.fetch=async()=>({ok:true,json:async()=>({code:'Ok',routes:[unknown]})});
 try{const set=await provider.route({origin:[38,-94],destination:[38.002,-94],alternatives:false});assert.equal(set.routes[0].steps[0].type,'continue');assert.equal(set.routes[0].steps[0].providerType,'use lane');}
 finally{globalThis.fetch=original;}
});
test('uses a safe iterative bounds fallback for long geometries',async()=>{
 const original=globalThis.fetch;
 const points=Array.from({length:150000},(_,i)=>[-94+i*1e-8,38+i*1e-8]);
 const long={distance:1,duration:1,geometry:{coordinates:points},legs:[]};
 globalThis.fetch=async()=>({ok:true,json:async()=>({code:'Ok',routes:[long]})});
 try{const set=await provider.route({origin:[38,-94],destination:[39,-93],alternatives:false});assert.ok(set.routes[0].bounds[0][0]<=set.routes[0].bounds[1][0]);}
 finally{globalThis.fetch=original;}
});
test('classifies invalid OSRM request responses as bad_response',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>({ok:false,status:400,json:async()=>({code:'InvalidQuery',message:'Invalid query'})});
 try{await assert.rejects(provider.route({origin:[38,-94],destination:[38.002,-94]}),e=>e.code==='bad_response');}
 finally{globalThis.fetch=original;}
});
