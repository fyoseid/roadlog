// Navigation QA scenarios (Phase 1 review): provider -> navigator with synthetic roads, driven like app.js does.
// Tests marked todo are open issues reported for js/nav (ChatGPT); they run but don't fail the suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
import {routes} from '../js/routing.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195, LM = 1 / (111195 * Math.cos(40 * Math.PI / 180));
const P = (n, e = 0) => [-75 + e * LM, 40 + n * M];                 // [lon, lat] as OSRM sends
const fx = (n, e, t, o = {}) => ({lat: 40 + n * M, lon: -75 + e * LM, acc: o.acc ?? 5, speed: o.speed ?? 15, heading: o.heading, t});
const S = (c, type, modifier) => ({maneuver: {location: c, type, modifier}, distance: 0, duration: 0, name: ''});
async function mk(coords, steps) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ok: true, status: 200, json: async () => ({code: 'Ok', routes: [{distance: 0, duration: 0, geometry: {coordinates: coords}, legs: [{steps}]}]})});
  try {
    const r = (await routes([coords[0][1], coords[0][0]], [coords.at(-1)[1], coords.at(-1)[0]])).routes[0];
    r.distanceM = r.cumM.at(-1); r.durationS = r.distanceM / 15;
    return r;
  } finally { globalThis.fetch = real; }
}
const north = Array.from({length: 101}, (_, k) => P(k * 20));          // 2 km straight north, 20 m vertices
const straight = () => mk(north, [S(north[0], 'depart'), S(north.at(-1), 'arrive')]);

test('tunnel: lost after gpsLostS, resumes at the right place with no reroute', async () => {
  const n = createNavigator(await straight(), NAV);
  for (let t = 0; t < 10; t++) n.update(fx(t * 15, 0, t * 1000), t * 1000);
  assert.equal(n.update(null, 18000).gps, 'ok');
  assert.equal(n.update(null, 19000).gps, 'lost');
  const s = n.update(fx(600, 0, 40000), 40000);
  assert.equal(s.gps, 'ok'); assert.ok(Math.abs(s.alongM - 600) < 5); assert.equal(s.reroute, null);
});

test('parallel road: 45 m away counts as on route (known limit), 70 m away triggers off-route', async () => {
  for (const [off, state] of [[45, 'on_route'], [70, 'off_route']]) {
    const n = createNavigator(await straight(), NAV); let s;
    for (let t = 0; t < 8; t++) s = n.update(fx(200 + t * 15, off, t * 1000, {heading: 0}), t * 1000);
    assert.equal(s.routeState, state, `${off} m`);
  }
});

test('missed turn: off-route reported about 100 m past the turn', async () => {
  const L = [...north.slice(0, 51), ...Array.from({length: 50}, (_, k) => P(1000, (k + 1) * 20))];
  const n = createNavigator(await mk(L, [S(L[0], 'depart'), S(L[50], 'turn', 'right'), S(L.at(-1), 'arrive')]), NAV);
  let at = null;
  for (let t = 0; t < 100 && at == null; t++) { const s = n.update(fx(t * 20, 0, t * 1000, {heading: 0}), t * 1000); if (s.reroute) at = t * 20; }
  assert.ok(at > 1000 && at <= 1150, 'reroute at ' + at);
});

test('stationary drift for 5 minutes: no reroute, progress does not creep', async () => {
  const n = createNavigator(await straight(), NAV);
  n.update(fx(500, 0, 0, {speed: 0}), 0);
  let rnd = 1; const r = () => (rnd = rnd * 16807 % 2147483647) / 2147483647 - 0.5;
  let maxA = 0;
  for (let t = 1; t < 300; t++) {
    const s = n.update(fx(500 + r() * 40, r() * 40, t * 1000, {acc: 15, speed: Math.abs(r()), heading: (r() + 0.5) * 360}), t * 1000);
    assert.equal(s.reroute, null); maxA = Math.max(maxA, s.alongM);
  }
  assert.ok(maxA < 530, 'max along ' + maxA);
});

test('leaving a garage: first fix 300 m off the road does not reroute', async () => {
  const n = createNavigator(await straight(), NAV);
  assert.equal(n.update(fx(0, 300, 0), 0).reroute, null);
  let s; for (let t = 1; t < 4; t++) s = n.update(fx(t * 15, 0, t * 1000), t * 1000);
  assert.equal(s.routeState, 'on_route');
});

test('long route (150,000 points): each fix is processed quickly', async () => {
  const big = Array.from({length: 150000}, (_, k) => P(k * 20));
  const n = createNavigator(await mk(big, [S(big[0], 'depart'), S(big.at(-1), 'arrive')]), NAV);
  const t0 = performance.now();
  for (let t = 0; t < 100; t++) n.update(fx(t * 20, 0, t * 1000), t * 1000);
  assert.ok((performance.now() - t0) / 100 < 50, 'ms per fix');
});

test('U-turn route: return leg is followed, no wrong-way reroute after the U-turn', {todo: 'matching keeps snapping to the outbound leg; progress stops at ~990 m and wrong_way fires'}, async () => {
  const ob = [...north.slice(0, 51), ...north.slice(0, 50).reverse()];
  const n = createNavigator(await mk(ob, [S(ob[0], 'depart'), S(ob[50], 'turn', 'uturn'), S(ob.at(-1), 'arrive')]), NAV);
  let s;
  for (let t = 0; t <= 60; t++) { const d = t * 30; s = n.update(fx(d <= 1000 ? d : 2000 - d, 0, t * 1000, {heading: d <= 1000 ? 0 : 180}), t * 1000); assert.equal(s.reroute, null, 'reroute at t=' + t); }
  assert.ok(s.alongM > 1700, 'along ' + s.alongM);
});

test('one GPS jump far ahead does not move progress to the end or report arrival', {todo: 'a single implausible forward jump is accepted; progress stays at the end'}, async () => {
  const n = createNavigator(await straight(), NAV);
  for (let t = 0; t < 5; t++) n.update(fx(500 + t * 15, 0, t * 1000), t * 1000);
  n.update(fx(1990, 0, 5000), 5000);                                  // 1.4 km in 1 s
  const s = n.update(fx(590, 0, 6000), 6000);
  assert.ok(s.alongM < 700, 'along ' + s.alongM); assert.equal(s.arrived, false);
});
