// Claude: multi-stop routes (Phase 3B engine foundation): provider legs, stop progress, reroute keeps stops.
import test from 'node:test';
import assert from 'node:assert/strict';
import {route as providerRoute, MAX_STOPS} from '../js/nav/provider.js';
import {createNavigator} from '../js/nav/progress.js';
import {remainingStops} from '../js/reroute.js';
import {stepText, rerouteRoutes} from '../js/routing.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195;
const P = k => [-94, 39 + k * M];           // [lon, lat] k metres north
const step = (type, k, extra = {}) => ({maneuver: {type, location: P(k), ...extra}, distance: 0, duration: 0, name: 'Main St'});
// straight 2 km north, one stop at 800 m
const raw = {distance: 2000, duration: 160,
  geometry: {coordinates: Array.from({length: 21}, (_, i) => P(i * 100))},
  legs: [
    {distance: 800, duration: 64, steps: [step('depart', 0), step('arrive', 800, {modifier: 'right'})]},
    {distance: 1200, duration: 96, steps: [step('depart', 800), step('turn', 1500, {modifier: 'left'}), step('arrive', 2000)]},
  ]};
async function withFetch(response, fn) {
  const original = globalThis.fetch, urls = [];
  globalThis.fetch = async u => { urls.push(String(u)); return {ok: true, json: async () => response}; };
  try { return await fn(urls); } finally { globalThis.fetch = original; }
}
const stop = [39 + 800 * M, -94];

test('provider: a stop becomes one "waypoint" step, legs know where each stop is', async () => {
  await withFetch({code: 'Ok', routes: [raw]}, async urls => {
    const set = await providerRoute({origin: [39, -94], destination: [39 + 2000 * M, -94], stops: [stop], heading: 0});
    const u = urls[0];
    assert.match(u, /-94,39;-94,39\.0071\d*;-94,39\.0179/);
    assert.match(u, /alternatives=false/, 'public OSRM gives no alternatives with stops');
    assert.match(decodeURIComponent(u), /bearings=0,45;;/, 'one bearing entry per coordinate');
    const r = set.routes[0];
    assert.deepEqual(r.steps.map(s => s.type), ['depart', 'waypoint', 'turn', 'arrive']);
    assert.equal(r.steps[1].stopIndex, 0);
    assert.ok(Math.abs(r.steps[1].atM - 800) < 1);
    assert.equal(r.legs.length, 2);
    assert.ok(Math.abs(r.legs[0].endAtM - 800) < 1); assert.equal(r.legs[0].final, false);
    assert.equal(r.legs[1].final, true); assert.ok(Math.abs(r.legs[1].endAtM - r.cumM.at(-1)) < 1e-6);
    assert.deepEqual(r.stops, [stop]); assert.deepEqual(set.stops, [stop]);
  });
});
test('provider: invalid or too many stops are refused before any request', async () => {
  await withFetch({code: 'Ok', routes: [raw]}, async urls => {
    await assert.rejects(providerRoute({origin: [39, -94], destination: [39.02, -94], stops: [[999, 0]]}), TypeError);
    await assert.rejects(providerRoute({origin: [39, -94], destination: [39.02, -94], stops: Array(MAX_STOPS + 1).fill(stop)}), TypeError);
    assert.equal(urls.length, 0);
  });
});
test('a single-leg route is unchanged: no waypoint step, one final leg', async () => {
  const one = {...raw, legs: [{distance: 2000, duration: 160, steps: [step('depart', 0), step('arrive', 2000)]}]};
  await withFetch({code: 'Ok', routes: [one]}, async urls => {
    const r = (await providerRoute({origin: [39, -94], destination: [39.02, -94], alternatives: false})).routes[0];
    assert.deepEqual(r.steps.map(s => s.type), ['depart', 'arrive']);
    assert.equal(r.legs.length, 1); assert.deepEqual(r.stops, []);
    assert.doesNotMatch(urls[0], /;.*;/);
  });
});

test('navigator: stopsPassed and nextStop follow progress; arrival only at the final destination', async () => {
  const r = await withFetch({code: 'Ok', routes: [raw]}, () => providerRoute({origin: [39, -94], destination: [39 + 2000 * M, -94], stops: [stop]}));
  const nav = createNavigator(r.routes[0], NAV); let s, t = 0;
  const go = m => { t += 1000; return nav.update({lat: 39 + m * M, lon: -94, acc: 5, speed: 15, heading: 0, t}, t); };
  for (let m = 0; m <= 600; m += 15) s = go(m);
  assert.equal(s.stopsPassed, 0); assert.equal(s.nextStop.index, 0); assert.ok(Math.abs(s.nextStop.toM - 200) < 20);
  assert.equal(s.step.type, 'waypoint');
  for (let m = 615; m <= 800; m += 15) s = go(m);
  for (let k = 0; k < 3; k++) s = go(800);                         // parked at the stop
  assert.equal(s.stopsPassed, 1); assert.equal(s.nextStop, null); assert.equal(s.arrived, false);
  for (let m = 815; m <= 2000; m += 15) s = go(m);
  for (let k = 0; k < 3; k++) s = go(2000);
  assert.equal(s.arrived, true);
});

test('remainingStops keeps every stop not yet reached, in order', () => {
  const r = {stops: [[1, 1], [2, 2], [3, 3]]};
  assert.deepEqual(remainingStops(r, {stopsPassed: 0}), [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(remainingStops(r, {stopsPassed: 2}), [[3, 3]]);
  assert.deepEqual(remainingStops(r, {stopsPassed: 9}), []);
  assert.deepEqual(remainingStops(r, null), [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(remainingStops({}, {stopsPassed: 0}), []);
});
test('rerouteRoutes passes the remaining stops to the provider', async () => {
  await withFetch({code: 'Ok', routes: [raw]}, async urls => {
    await rerouteRoutes([39 + 300 * M, -94], [39 + 2000 * M, -94], {stops: [stop]});
    assert.equal(urls[0].split('?')[0].split(';').length, 3);
  });
});
test('wording: "Arrive at stop 1, on the right"', () => {
  assert.equal(stepText({type: 'waypoint', stopIndex: 0, modifier: 'right'}), 'Arrive at stop 1, on the right');
  assert.equal(stepText({type: 'waypoint', stopIndex: 2}), 'Arrive at stop 3');
});
