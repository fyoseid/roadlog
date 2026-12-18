import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHours, hoursStatus} from '../js/hours.js';
import {intentOf, rank, nameRegex, norm, suggestCategories} from '../js/search.js';

const at = (dow, h, m = 0) => { const d = new Date(2026, 11, 14 + dow, h, m); return d; }; // Dec 14 2026 is a Monday

test('opening hours: common forms', () => {
  const p = parseHours('Mo-Fr 07:00-22:00; Sa,Su 08:00-20:00');
  assert.equal(hoursStatus(p, at(0, 12)).open, true);
  assert.match(hoursStatus(p, at(0, 12)).text, /closes 10/);
  assert.equal(hoursStatus(p, at(5, 7)).open, false);
  assert.match(hoursStatus(p, at(5, 7)).text, /opens 8/);
  assert.equal(hoursStatus(parseHours('24/7')).text, 'Open 24 hours');
  assert.equal(hoursStatus(parseHours('Mo-Su 00:00-24:00')).text, 'Open 24 hours');
});
test('opening hours: overnight and days off', () => {
  const p = parseHours('Mo-Sa 18:00-02:00; Su off');
  assert.equal(hoursStatus(p, at(1, 1)).open, true, 'Tuesday 1am is Monday night');
  assert.equal(hoursStatus(p, at(6, 20)).open, false, 'Sunday off');
  assert.equal(hoursStatus(p, at(0, 1)).open, false, 'Monday 1am: Sunday was off');
});
test('opening hours: until midnight', () => {
  const p = parseHours('Mo-Su 11:00-00:00');
  assert.equal(hoursStatus(p, at(2, 14, 47)).open, true);
  assert.match(hoursStatus(p, at(2, 14, 47)).text, /closes 12/);
  assert.match(hoursStatus(p, at(2, 9)).text, /opens 11/);
});
test('opening hours: unknown forms give no status', () => {
  assert.equal(parseHours('Mo-Fr sunrise-sunset'), null);
  assert.equal(parseHours('Jan-Mar Mo 10:00-12:00'), null);
  assert.equal(parseHours(''), null);
});
test('intent: categories vs names vs addresses', () => {
  assert.equal(intentOf('Gas stations').kind, 'category');
  assert.equal(intentOf('coffee shops near me').cat.id, 'coffee');
  assert.equal(intentOf("Casey's").kind, 'text');
  assert.equal(intentOf('123 Main St').kind, 'address');
  assert.equal(intentOf('66061').kind, 'address');
  assert.equal(suggestCategories('gas')[0].id, 'fuel');
});
test('ranking: nearest matching first, exact city on top, duplicates merged', () => {
  const r = rank([
    {name: "Casey's", lat: 39.0, lon: -94.5, distM: 30000, poi: true},
    {name: "Casey's", lat: 38.9, lon: -94.8, distM: 2000, poi: true},
    {name: "Casey's", lat: 38.9, lon: -94.8001, distM: 2010, hours: {always: true}, poi: true},
    {name: 'Caseys Lane', lat: 38.8, lon: -94.8, distM: 500, place: false},
  ], norm("casey's"));
  assert.equal(r.length, 3);
  assert.equal(r[0].distM, 2000); assert.ok(r[0].hours, 'merged hours');
  assert.equal(r[1].distM, 30000);
  const c = rank([{name: 'Springfield', place: true, distM: 900000, lat: 1, lon: 1}, {name: 'Springfield Ave', distM: 10, lat: 2, lon: 2}], 'springfield');
  assert.equal(c[0].name, 'Springfield');
  const k = rank([{name: 'Lawrence Ct', distM: 10, lat: 3, lon: 3}, {name: 'Lawrence', place: true, address: 'Douglas, Kansas', distM: 40000, lat: 4, lon: 4}], norm('Lawrence, Kansas'), 'address');
  assert.equal(k[0].name, 'Lawrence');
});
test('name regex ignores apostrophes', () => {
  const re = new RegExp(nameRegex(norm("Casey's")), 'i');
  assert.ok(re.test("Casey's")); assert.ok(re.test('Caseys General Store')); assert.ok(!re.test('Mr Kasey'));
  assert.ok(new RegExp(nameRegex(norm('home depot')), 'i').test('The Home Depot'));
});

import {searchPhoton,reverse} from '../js/search.js';
test('house number without a street does not become a verified Photon or reverse address',async()=>{
  const previous=globalThis.fetch;
  const properties={name:'Cafe',housenumber:'123',city:'Lenexa',state:'Kansas',osm_type:'N',osm_id:1};
  globalThis.fetch=async()=>({ok:true,json:async()=>({features:[{geometry:{coordinates:[-94,39]},properties}]})});
  try{
    let [r]=await searchPhoton('Cafe',[39,-94]);
    assert.equal(r.hasStreet,false);assert.equal(r.address,'Lenexa, Kansas');
    assert.equal(await reverse(r,undefined,false),'');
    properties.street='Main St';
    [r]=await searchPhoton('Cafe',[39,-94]);
    assert.equal(r.hasStreet,true);assert.equal(r.address,'123 Main St, Lenexa, Kansas');
    assert.equal(await reverse(r,undefined,false),'123 Main St, Lenexa, Kansas');
    properties.street=' ';
    [r]=await searchPhoton('Cafe',[39,-94]);assert.equal(r.hasStreet,false);
  }finally{globalThis.fetch=previous;}
});
import {createSearchLifecycle} from '../js/search.js';
function searchClock(){
  let seq=0;
  const timers=new Map();
  const lifecycle=createSearchLifecycle({schedule:fn=>{timers.set(++seq,fn);return seq;},unschedule:id=>timers.delete(id)});
  const take=()=>[...timers.values()][0];
  const fire=()=>{const [id,fn]=[...timers.entries()][0];timers.delete(id);fn();};
  return {lifecycle,timers,take,fire};
}
test('category or full-list search invalidates a queued typed-query callback',()=>{
  const {lifecycle,timers,take}=searchClock(), draws=[];
  lifecycle.defer(()=>{lifecycle.begin();draws.push('live');},350);
  const stale=take();
  const list=lifecycle.begin();draws.push('list');
  assert.equal(timers.size,0);
  stale(); // Even a callback already dispatched by the browser is obsolete.
  assert.deepEqual(draws,['list']);assert.ok(lifecycle.isCurrent(list));
  assert.equal(list.signal.aborted,false);
});
test('rapid typing keeps only the newest debounce; Done clears a queued search',()=>{
  const {lifecycle,timers,take,fire}=searchClock(), draws=[];
  lifecycle.defer(()=>draws.push('ga'),350);
  const stale=take();
  lifecycle.defer(()=>draws.push('gas'),350);
  stale();assert.equal(timers.size,1);
  fire();assert.deepEqual(draws,['gas']);
  lifecycle.defer(()=>draws.push('coffee'),350);
  const closing=take();lifecycle.cancel();closing();
  assert.equal(timers.size,0);assert.deepEqual(draws,['gas']);
});
test('dismissal and replacement invalidate late provider completions even when fetch ignores abort',async()=>{
  const {lifecycle}=searchClock(), rendered=[];
  let finish;
  const old=lifecycle.begin();
  const completion=new Promise(resolve=>{finish=resolve;}).then(()=>{
    if(lifecycle.isCurrent(old))rendered.push('late provider result');
  });
  lifecycle.cancel();const newer=lifecycle.begin();
  finish();await completion;
  assert.equal(old.signal.aborted,true);
  assert.equal(lifecycle.isCurrent(old),false);
  assert.equal(lifecycle.isCurrent(newer),true);
  assert.deepEqual(rendered,[]);
  lifecycle.cancel();assert.equal(lifecycle.isCurrent(newer),false);
});
test('the secondary business lookup wait clears on cancellation and completes only for the active search',async()=>{
  const {lifecycle,timers,take,fire}=searchClock(),old=lifecycle.begin();
  const waiting=lifecycle.wait(old,500);const stale=take();
  const list=lifecycle.begin();
  assert.equal(await waiting,false);assert.equal(timers.size,0);
  stale();assert.equal(lifecycle.isCurrent(list),true);
  assert.equal(await lifecycle.wait(old,500),false);
  const next=lifecycle.wait(list,500);
  fire();assert.equal(await next,true);assert.equal(timers.size,0);
});
