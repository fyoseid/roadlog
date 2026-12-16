// Integration: provider -> navigator, driven the way app.js drives it (config NAV, fixes + 1 s watchdog).
// Assertions marked todo are known issues reported to the navigation engine owner; they run but don't fail the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import {routes} from '../js/routing.js';
import {createNavigator} from '../js/nav/progress.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195, lonPerM = 1 / (111195 * Math.cos(40 * Math.PI / 180));
const coords = Array.from({length: 21}, (_, k) => [-75, 40 + k * 100 * M]);     // 2 km straight north
const st = (i, type, modifier) => ({maneuver: {location: coords[i], type, modifier}, distance: 0, duration: 0, name: ''});
const osrm = {code: 'Ok', routes: [{distance: 2000, duration: 200, geometry: {coordinates: coords}, legs: [{summary: '', steps: [st(0, 'depart'), st(10, 'turn', 'right'), st(20, 'arrive')]}]}]};
async function R() {
  const real = globalThis.fetch; globalThis.fetch = async () => ({ok: true, status: 200, json: async () => structuredClone(osrm)});
  try { return (await routes([40, -75], [40.018, -75])).routes[0]; } finally { globalThis.fetch = real; }
}
const fix = (northM, eastM = 0, acc = 5, t = 0, extra = {}) => ({lat: 40 + northM * M, lon: -75 + eastM * lonPerM, acc, speed: 15, t, ...extra});
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('progress, remaining distance, ETA and step countdown', async () => {
  const nav = createNavigator(await R(), NAV);
  const s = nav.update(fix(300, 0, 5, 0), 0);
  near(s.remainingS, 200 * (s.remainingM / 2000), 0.5, 'ETA scales provider duration');
  assert.equal(s.etaMs, s.remainingS * 1000);
  assert.equal(s.stepIndex, 1); assert.equal(s.step.type, 'turn');
  assert.equal(s.routeState, 'on_route'); assert.equal(s.gps, 'ok'); assert.ok(Number.isInteger(s.segIndex));
  const t = nav.update(fix(1200, 0, 5, 1000), 1000);
  assert.equal(t.stepIndex, 2); assert.ok(t.remainingM < s.remainingM);
});

test('progress is not held 12 m behind the car', {todo: 'alongM uses match - backtrackToleranceM even when moving forward'}, async () => {
  const nav = createNavigator(await R(), NAV);
  near(nav.update(fix(500, 0, 5, 0), 0).alongM, 500, 2, 'alongM');
});

test('GPS drift: jumpy fixes do not trigger a reroute; weak fixes never count', async () => {
  const nav = createNavigator(await R(), NAV);
  nav.update(fix(300, 0, 5, 0), 0);
  assert.equal(nav.update(fix(320, 120, 5, 1000), 1000).reroute, null);
  assert.equal(nav.update(fix(340, 90, 5, 2000), 2000).reroute, null);
  assert.equal(nav.update(fix(360, 5, 5, 3000), 3000).routeState, 'on_route');
  let s; for (let k = 0; k < 6; k++) s = nav.update(fix(400, 300, 120, 4000 + k * 1000), 4000 + k * 1000);
  assert.equal(s.gps, 'weak'); assert.equal(s.reroute, null);
});

test(`off-route after ${NAV.offRouteFixes} accurate fixes, cleared by a new route`, async () => {
  const nav = createNavigator(await R(), NAV);
  let s; for (let k = 0; k < NAV.offRouteFixes; k++) s = nav.update(fix(300 + k * 10, 150, 5, k * 1000), k * 1000);
  assert.equal(s.routeState, 'off_route'); assert.deepEqual(s.reroute, {reason: 'off_route'});
  nav.setRoute(await R());
  s = nav.update(fix(340, 0, 5, 5000), 5000); assert.equal(s.routeState, 'on_route'); assert.equal(s.reroute, null);
});

test('wrong way: driving against the route asks for a reroute', async () => {
  const nav = createNavigator(await R(), NAV);
  let s; for (let k = 0; k < 3; k++) s = nav.update(fix(800 - k * 15, 0, 5, k * 1000, {heading: 180}), k * 1000);
  assert.deepEqual(s.reroute, {reason: 'wrong_way'});
});

test('GPS loss after gpsLostS without fixes, recovery on the next fix', async () => {
  const nav = createNavigator(await R(), NAV);
  nav.update(fix(300, 0, 5, 0), 0);
  assert.equal(nav.update(null, 5000).gps, 'ok');
  const lost = nav.update(null, NAV.gpsLostS * 1000);
  assert.equal(lost.gps, 'lost'); assert.equal(lost.reroute, null);
  const back = nav.update(fix(800, 0, 5, 31000), 31000);
  assert.equal(back.gps, 'ok'); assert.equal(back.routeState, 'on_route');
});

test('steady weak fixes stay "weak" instead of flickering to "lost"', {todo: 'weak fixes do not refresh lastFixAt'}, async () => {
  const nav = createNavigator(await R(), NAV);
  nav.update(fix(300, 0, 5, 0), 0);
  const seen = new Set();
  for (let t = 1; t <= 20; t++) { seen.add(nav.update(fix(310, 0, 80, t * 1000), t * 1000).gps); seen.add(nav.update(null, t * 1000 + 500).gps); }
  assert.deepEqual([...seen], ['weak']);
});

test('no "lost" before gpsLostS has passed at the start of a drive', {todo: 'initial gps state is lost'}, async () => {
  const nav = createNavigator(await R(), NAV);
  assert.notEqual(nav.update(null, 0).gps, 'lost');
});

test('arrival at the end of the route, not before', async () => {
  const nav = createNavigator(await R(), NAV);
  assert.equal(nav.update(fix(1900, 0, 5, 0), 0).arrived, false);
  assert.equal(nav.update(fix(1995, 0, 5, 1000), 1000).arrived, true);
});

test('maneuvers stay in route order on an out-and-back route', {todo: 'provider places maneuvers by global nearest point'}, async () => {
  const ob = [...coords.slice(0, 11), ...coords.slice(0, 10).reverse()];
  const js = {code: 'Ok', routes: [{distance: 2000, duration: 200, geometry: {coordinates: ob}, legs: [{steps: [
    {maneuver: {location: ob[0], type: 'depart'}}, {maneuver: {location: ob[10], type: 'turn', modifier: 'uturn'}},
    {maneuver: {location: ob[18], type: 'turn', modifier: 'right'}}, {maneuver: {location: ob.at(-1), type: 'arrive'}}]}]}]};
  const real = globalThis.fetch; globalThis.fetch = async () => ({ok: true, status: 200, json: async () => js});
  try {
    const r = (await routes([40, -75], [40.0001, -75])).routes[0];
    for (let k = 1; k < r.steps.length; k++) assert.ok(r.steps[k].atM >= r.steps[k - 1].atM, 'atM order ' + r.steps.map(s => Math.round(s.atM)));
  } finally { globalThis.fetch = real; }
});
