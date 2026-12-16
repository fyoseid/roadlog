import test from 'node:test';
import assert from 'node:assert/strict';
import {rank,searchPhoton} from '../js/search.js';
import {placeAddress,searchHome} from '../js/ui.js';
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
