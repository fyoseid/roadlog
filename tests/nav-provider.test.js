import test from 'node:test';
import assert from 'node:assert/strict';
import {provider} from '../js/nav/provider.js';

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
