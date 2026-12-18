import test from 'node:test';
import assert from 'node:assert/strict';
import {ALONG, corridor, corridorQuery, placeOnRoute, placesAlong, remainingStopsAt, stopsWithPlace, detourCost, addedTimes, pointAlong} from '../js/nav/along.js';
import {CATEGORIES} from '../js/search.js';
import {cumulative} from '../js/geo.js';

const M = 1 / 111195, LON = M / Math.cos(39 * Math.PI / 180);
// 10 km straight north, a point every 500 m
const geometry = Array.from({length: 21}, (_, i) => [39 + i * 500 * M, -94]);
const route = {geometry, cumM: cumulative(geometry), durationS: 600, distanceM: 10000, stops: [], legs: [{index: 0, endAtM: 10000, final: true}]};
const at = (d, east = 0, name = 'P' + d) => ({name, lat: 39 + d * M, lon: -94 + east * LON});

test('corridor covers only the road ahead, capped in points', () => {
  const pts = corridor(route, 2000, {aheadM: 3000, sampleM: 500});
  assert.equal(pts.length, 7);
  assert.ok(Math.abs(pts[0][0] - (39 + 2000 * M)) < 1e-6);
  assert.ok(Math.abs(pts.at(-1)[0] - (39 + 5000 * M)) < 1e-6);
  assert.ok(corridor(route, 0, {aheadM: 1e6, sampleM: 10, maxPoints: 30}).length <= 31);
  assert.deepEqual(corridor(route, 9800).at(-1), geometry.at(-1));
  const q = corridorQuery(CATEGORIES.find(c => c.id === 'fuel'), pts.slice(0, 2), 800);
  assert.match(q, /nwr\["amenity"="fuel"\]\(around:800,39\.01799,-94\.00000,39\.02248,-94\.00000\);/);
});

test('places are measured against the road ahead, never behind the car', () => {
  const p = placeOnRoute(route, [39 + 3000 * M, -94 + 200 * LON], 1000);
  assert.ok(Math.abs(p.alongM - 3000) < 1 && Math.abs(p.offRouteM - 200) < 1);
  const behind = placeOnRoute(route, [39 + 500 * M, -94], 1000);
  assert.ok(behind.behind && Math.abs(behind.alongM - 1000) < 1e-6, 'a place behind is marked');
  assert.equal(pointAlong(route, 0)[0], 39);
});

test('placesAlong keeps places near the road ahead, nearest ahead first, no duplicates', () => {
  const list = placesAlong(route, [at(6000, 100), at(3000, -300), at(500, 0, 'behind'), at(4000, 2000, 'far off'), at(3050, -250, 'P3000'), at(9000, 0)], 1000, {aheadM: 7000});
  assert.deepEqual(list.map(p => p.name), ['P3000', 'P6000']);
  assert.ok(Math.abs(list[0].aheadM - 2000) < 1);
  assert.equal(placesAlong(route, [at(3000)], 0, {maxResults: 0}).length, 0);
});

test('a new stop goes in road order among the stops still ahead', () => {
  const r = {...route, stops: [[1, 1], [2, 2], [3, 3]], legs: [{index: 0, endAtM: 2000}, {index: 1, endAtM: 5000}, {index: 2, endAtM: 8000}, {index: 3, endAtM: 10000, final: true}]};
  assert.deepEqual(remainingStopsAt(r, 2500).map(x => x.stop), [[2, 2], [3, 3]]);
  assert.deepEqual(stopsWithPlace(r, 2500, {lat: 9, lon: 9, alongM: 6000}), {stops: [[2, 2], [9, 9], [3, 3]], insertAt: 1});
  assert.deepEqual(stopsWithPlace(r, 2500, {lat: 9, lon: 9, alongM: 3000}).insertAt, 0);
  assert.deepEqual(stopsWithPlace(r, 2500, {lat: 9, lon: 9, alongM: 9000}), {stops: [[2, 2], [3, 3], [9, 9]], insertAt: 2});
  assert.deepEqual(stopsWithPlace(route, 0, {lat: 9, lon: 9, alongM: 10}), {stops: [[9, 9]], insertAt: 0});
});

test('detour cost comes from two real routes; addedTimes asks one at a time and keeps stops', async () => {
  assert.deepEqual(detourCost({durationS: 600, distanceM: 10000}, {durationS: 754.4, distanceM: 10950, trafficAware: true}, 1000),
    {addedS: 154, addedM: 950, driveS: 754, etaMs: 755000, baseEtaMs: 601000, trafficAware: true});
  const r = {...route, stops: [[39 + 7000 * M, -94]], legs: [{index: 0, endAtM: 7000}, {index: 1, endAtM: 10000, final: true}]};
  const calls = [];
  let busy = 0;
  const routeFn = async (o) => {
    assert.equal(busy++, 0, 'one request at a time'); await new Promise(res => setTimeout(res, 2)); busy--;
    calls.push(o.stops.map(s => s.map(v => +v.toFixed(5))));
    if (o.stops.length === 1) return {routes: [{durationS: 600, distanceM: 10000}]};
    if (o.stops[0][0] === 39 + 3000 * M && o.stops.length === 2 && o.stops[0][1] === -94 + 100 * LON) throw Object.assign(new Error('x'), {code: 'network'});
    return {routes: [{durationS: 600 + o.stops.length * 30 + (o.stops[1][0] > 39.07 ? 100 : 0), distanceM: 10500}]};
  };
  const places = placesAlong(r, [at(3000, 100), at(5000, 50), at(8000, 20)], 1000);
  const {base, results} = await addedTimes({route: r, fromM: 1000, origin: [39, -94], destination: geometry.at(-1), now: 0}, places, routeFn);
  assert.equal(base.durationS, 600);
  assert.equal(calls.length, 4);
  assert.deepEqual(results.map(x => [x.name, x.addedS ?? x.error, x.insertAt]), [['P5000', 60, 0], ['P8000', 160, 1], ['P3000', 'network', 0]]);
  assert.equal(results[0].etaMs, 660000);
  assert.equal(ALONG.maxDetours, 5);
});
