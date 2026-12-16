// Claude: road awareness (Phase 3A engine side): signs checked against the route, data status.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoadInfo, signsOnRoute, createSignTracker, createRoadInfo, tileQuery, tileKey} from '../js/roadinfo.js';

// Route: straight north along lon -94 from 39.000 to 39.010 (~1.1 km).
const N = 11, route = {geometry: Array.from({length: N}, (_, i) => [39 + i * 0.001, -94])};
const M = 111195 * 0.001;   // metres per 0.001 deg latitude
const pt = (lat, lon) => ({lat, lon});
// Main road (way 1) runs north with node ids 100..110; cross street (way 2) runs east through 39.005.
function data(extraNodes = [], mainTags = {}) {
  return {elements: [
    {type: 'way', id: 1, tags: {highway: 'secondary', ...mainTags}, nodes: route.geometry.map((_, i) => 100 + i), geometry: route.geometry.map(([a, b]) => pt(a, b))},
    {type: 'way', id: 2, tags: {highway: 'residential'}, nodes: [200, 105, 201], geometry: [pt(39.005, -94.001), pt(39.005, -94), pt(39.005, -93.999)]},
    {type: 'node', id: 105, lat: 39.005, lon: -94, tags: {highway: 'traffic_signals'}},
    ...extraNodes,
  ]};
}

test('parseRoadInfo keeps yields, sign direction and the ways a sign sits on', () => {
  const info = parseRoadInfo(data([{type: 'node', id: 103, lat: 39.003, lon: -94, tags: {highway: 'give_way', direction: 'Forward'}}]));
  const y = info.signs.find(s => s.id === 103), sig = info.signs.find(s => s.id === 105);
  assert.equal(y.type, 'give_way'); assert.equal(y.dir, 'forward');
  assert.equal(y.ways.length, 1); assert.ok(y.ways[0].bearing < 1 || y.ways[0].bearing > 359);
  assert.equal(sig.ways.length, 2);                       // intersection node: main road and cross street
  assert.match(tileQuery(tileKey(39, -94)), /traffic_signals\|stop\|give_way/);
});

test('signsOnRoute keeps signs for our direction, drops the opposite direction and cross streets', () => {
  const info = parseRoadInfo(data([
    {type: 'node', id: 102, lat: 39.002, lon: -94, tags: {highway: 'stop', direction: 'forward'}},     // applies northbound: ours
    {type: 'node', id: 104, lat: 39.004, lon: -94, tags: {highway: 'stop', direction: 'backward'}},    // southbound only
    {type: 'node', id: 200, lat: 39.005, lon: -94.001, tags: {highway: 'stop'}},                       // on the cross street, ~86 m off
    {type: 'node', id: 107, lat: 39.007, lon: -94, tags: {highway: 'give_way'}},                       // no direction: unknown
  ]));
  const on = signsOnRoute(route, info.signs);
  assert.deepEqual(on.map(s => s.id), [102, 105, 107]);
  assert.equal(on[0].direction, 'matches'); assert.equal(on[2].direction, 'unknown');
  assert.ok(Math.abs(on[0].atM - 2 * M) < 1);
});

test('a sign on a cross street right next to the route is not ours', () => {
  const info = parseRoadInfo({elements: [
    ...data().elements,
    {type: 'way', id: 3, tags: {highway: 'residential'}, nodes: [300, 301], geometry: [pt(39.006, -94.00005), pt(39.006, -94.001)]},
    {type: 'node', id: 300, lat: 39.006, lon: -94.00005, tags: {highway: 'stop'}},   // 4 m from our line, on the side street
  ]});
  assert.equal(signsOnRoute(route, info.signs).some(s => s.id === 300), false);
});

test('signs not on any mapped way count only when right on the route line', () => {
  const near = {id: 9, lat: 39.003, lon: -94.00005, type: 'stop'};   // ~4 m
  const far = {id: 10, lat: 39.004, lon: -94.00012, type: 'stop'};   // ~10 m
  assert.deepEqual(signsOnRoute(route, [near, far]).map(s => s.id), [9]);
  assert.deepEqual(signsOnRoute(route, [{id: 11, lat: 39.004, lon: -94, type: 'crossing'}]), []);
});

test('a one-way road makes a sign on it ours', () => {
  const info = parseRoadInfo(data([{type: 'node', id: 106, lat: 39.006, lon: -94, tags: {highway: 'stop'}}], {oneway: 'yes'}));
  assert.equal(signsOnRoute(route, info.signs).find(s => s.id === 106).direction, 'matches');
});

test('createSignTracker returns signs ahead with distance and caches each sign once', () => {
  const info = parseRoadInfo(data([{type: 'node', id: 102, lat: 39.002, lon: -94, tags: {highway: 'stop', direction: 'forward'}}]));
  const t = createSignTracker(route);
  let a = t.ahead(0, info.signs, {aheadM: 400});
  assert.deepEqual(a.map(s => s.id), [102]); assert.ok(Math.abs(a[0].distM - 2 * M) < 1);
  a = t.ahead(300, info.signs, {aheadM: 400});
  assert.deepEqual(a.map(s => s.id), [105]);              // stop sign is behind, signal at ~556 m is ahead
  assert.equal(t.size, 2);
  assert.deepEqual(t.ahead(NaN, info.signs), []);
});

test('road data status: none, loading, ready with age, retrying after failure', async () => {
  let now = 0, release;
  const body = data();
  const ri = createRoadInfo({now: () => now, endpoints: ['a', 'b'], fetcher: () => new Promise(r => { release = () => r({ok: true, json: async () => body}); })});
  const f = {lat: 39.0055, lon: -94.0055, acc: 5};
  assert.equal(ri.status(null).state, 'none');
  assert.equal(ri.status(f).state, 'none');
  const p = ri.refresh(f); assert.equal(ri.status(f).state, 'loading');
  release(); await p;
  now = 5000; assert.deepEqual(ri.status(f), {state: 'ready', ageMs: 5000});
  assert.deepEqual(ri.signsNear(f.lat, f.lon).map(s => s.id), [105]);
  const bad = createRoadInfo({now: () => now, endpoints: ['a'], fetcher: async () => ({ok: false, status: 429, headers: {get: () => null}})});
  await bad.refresh(f); assert.equal(bad.status(f).state, 'retrying');
});

test('current() still gives the map only stop signs and signals', async () => {
  const body = data([{type: 'node', id: 103, lat: 39.003, lon: -94, tags: {highway: 'give_way'}}]);
  const ri = createRoadInfo({now: () => 0, endpoints: ['a'], fetcher: async () => ({ok: true, json: async () => body})});
  const f = {lat: 39.0055, lon: -94.0055, acc: 5};
  await ri.refresh(f);
  assert.deepEqual(ri.current(f, 'on_route').signs.map(s => s.type), ['traffic_signals']);
  assert.ok(ri.signsNear(f.lat, f.lon).some(s => s.type === 'give_way'));
});

test('divided road: the opposite one-way carriageway is not ours, and one junction gives one signal', () => {
  const east = -93.99985;   // opposite carriageway ~13 m east, one-way southbound, drawn north to south
  const info = parseRoadInfo({elements: [
    {type: 'way', id: 1, tags: {highway: 'primary', oneway: 'yes'}, nodes: route.geometry.map((_, i) => 100 + i), geometry: route.geometry.map(([a, b]) => pt(a, b))},
    {type: 'way', id: 4, tags: {highway: 'primary', oneway: 'yes'}, nodes: [410, 405, 400], geometry: [pt(39.010, east), pt(39.005, east), pt(39.000, east)]},
    {type: 'node', id: 405, lat: 39.005, lon: east, tags: {highway: 'traffic_signals'}},
    {type: 'node', id: 105, lat: 39.005, lon: -94, tags: {highway: 'traffic_signals'}},
    {type: 'node', id: 106, lat: 39.00508, lon: -94, tags: {highway: 'traffic_signals'}},   // second node, same junction (~9 m on)
  ]});
  const on = signsOnRoute(route, info.signs, {maxOffM: 15});
  assert.deepEqual(on.map(s => s.id), [105]);
  assert.equal(on[0].direction, 'matches');
});
