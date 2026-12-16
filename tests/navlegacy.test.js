// Temporary navigator + reroute rules (js/navlegacy.js). Replaced by tests/nav/ once ChatGPT's modules land.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fromOsrm} from '../js/routing.js';
import {createLegacyNavigator, createRerouteGate} from '../js/navlegacy.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195;
const coords = Array.from({length: 21}, (_, k) => [-75, 40 + k * 100 * M]);     // 2 km straight north
const st = (i, type) => ({maneuver: {location: coords[i], type}, distance: 0, duration: 0, name: ''});
const R = () => fromOsrm({distance: 2000, duration: 200, geometry: {coordinates: coords}, legs: [{summary: '', steps: [st(0, 'depart'), st(10, 'turn'), st(20, 'arrive')]}]}, 0);
const DEST = [40 + 2000 * M, -75];
const lonPerM = 1 / (111195 * Math.cos(40 * Math.PI / 180));
const fix = (northM, eastM = 0, acc = 5) => ({lat: 40 + northM * M, lon: -75 + eastM * lonPerM, acc, speed: 15});

test('route progress, remaining distance and ETA', () => {
  const nav = createLegacyNavigator(R(), DEST);
  const s = nav.update(fix(500), 1000);
  assert.ok(Math.abs(s.alongM - 500) < 2); assert.ok(Math.abs(s.remainingM - 1500) < 2);
  assert.ok(Math.abs(s.remainingS - 150) < 1);                 // 200 s route, 75% left
  assert.equal(s.etaMs, 1000 + s.remainingS * 1000);
  assert.equal(s.stepIndex, 1); assert.ok(Math.abs(s.toManeuverM - 500) < 2);
  assert.equal(s.routeState, 'on_route'); assert.equal(s.gps, 'ok'); assert.equal(s.arrived, false);
  const t = nav.update(fix(1200), 2000);
  assert.equal(t.stepIndex, 2); assert.ok(t.remainingM < s.remainingM);
});

test('GPS drift: one or two jumpy fixes do not trigger a reroute', () => {
  const nav = createLegacyNavigator(R(), DEST);
  nav.update(fix(300), 0);
  let s = nav.update(fix(320, 120), 1000); assert.equal(s.routeState, 'uncertain'); assert.equal(s.reroute, null);
  s = nav.update(fix(340, 90), 2000); assert.equal(s.reroute, null);
  s = nav.update(fix(360, 5), 3000); assert.equal(s.routeState, 'on_route');  // back on the road: count resets
  s = nav.update(fix(380, 120), 4000); assert.equal(s.reroute, null);
});

test('inaccurate fixes (> 50 m accuracy) are marked weak and never count toward off-route', () => {
  const nav = createLegacyNavigator(R(), DEST);
  let s;
  for (let k = 0; k < 6; k++) s = nav.update(fix(300 + k * 10, 200, 120), k * 1000);
  assert.equal(s.gps, 'weak'); assert.equal(s.reroute, null); assert.equal(s.routeState, 'on_route');
});

test(`off-route after ${NAV.offRouteFixes} accurate fixes beyond ${NAV.offRouteM} m`, () => {
  const nav = createLegacyNavigator(R(), DEST);
  let s;
  for (let k = 0; k < NAV.offRouteFixes; k++) s = nav.update(fix(300 + k * 10, 150), k * 1000);
  assert.equal(s.routeState, 'off_route'); assert.deepEqual(s.reroute, {reason: 'off_route'});
  nav.setRoute(R());                                            // new route clears the count
  s = nav.update(fix(340, 0), 5000); assert.equal(s.routeState, 'on_route'); assert.equal(s.reroute, null);
});

test('GPS loss after 10 s without fixes, and recovery on the next fix', () => {
  const nav = createLegacyNavigator(R(), DEST);
  nav.update(fix(300), 0);
  assert.equal(nav.update(null, 5000).gps, 'ok');
  const lost = nav.update(null, 10000);
  assert.equal(lost.gps, 'lost'); assert.equal(lost.reroute, null);
  assert.ok(Math.abs(lost.remainingM - 1700) < 2, 'keeps last known progress');
  assert.equal(nav.update(null, 30000).gps, 'lost');
  const back = nav.update(fix(800), 31000);
  assert.equal(back.gps, 'ok'); assert.equal(back.routeState, 'on_route');
  assert.equal(createLegacyNavigator(R(), DEST).update(null, 20000).gps, 'lost'); // never had a fix
});

test('arrival within the radius, not before', () => {
  const nav = createLegacyNavigator(R(), DEST);
  assert.equal(nav.update(fix(1900), 0).arrived, false);
  assert.equal(nav.update(fix(1990), 1000).arrived, true);
});

test('reroute gate: cooldown, one at a time, demo and GPS rules, cancel', () => {
  const g = createRerouteGate({cooldownMs: 12000});
  assert.equal(g.allow(0, 'ok'), true);
  assert.equal(g.allow(0, 'weak'), false); assert.equal(g.allow(0, 'lost'), false);
  const c1 = g.begin(0);
  assert.equal(g.allow(20000, 'ok'), false, 'one request at a time');
  g.end(c1);
  assert.equal(g.allow(11999, 'ok'), false, 'cooldown');
  assert.equal(g.allow(12000, 'ok'), true);
  const c2 = g.begin(12000); g.cancel();
  assert.equal(c2.signal.aborted, true); assert.equal(g.busy, false);
  g.end(c2);                                                    // late finish of a cancelled request is harmless
  assert.equal(createRerouteGate({demo: true}).allow(0, 'ok'), false);
});
