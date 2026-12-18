// Claude: live traffic (Mapbox driving-traffic) in the engine, with OSRM fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import {route as providerRoute, trafficConfigured} from '../js/nav/provider.js';
import {trafficAhead, createTrafficMonitor, refreshTraffic} from '../js/nav/traffic.js';
import {createNavigator} from '../js/nav/progress.js';
import {SERVICES} from '../js/config.js';
// These tests check the no-traffic (OSRM) path; traffic tests set a token themselves.
SERVICES.mapbox.token = '';

const M = 1 / 111195;
const P = k => [-94, 39 + k * M];
// 2 km north in 4 segments of 500 m; Mapbox-style response with traffic fields
const mapboxRaw = (dur = 300, typical = 180) => ({distance: 2000, duration: dur, duration_typical: typical,
  geometry: {coordinates: [P(0), P(500), P(1000), P(1500), P(2000)]},
  legs: [{distance: 2000, duration: dur, duration_typical: typical,
    annotation: {congestion: ['low', 'heavy', 'heavy', 'severe'], duration: [40, 90, 90, 80]},
    steps: [{maneuver: {type: 'depart', location: P(0)}, distance: 0, duration: 0}, {maneuver: {type: 'arrive', location: P(2000)}, distance: 0, duration: 0}]}]});
const osrmRaw = {distance: 2000, duration: 180, geometry: {coordinates: [P(0), P(2000)]},
  legs: [{steps: [{maneuver: {type: 'depart', location: P(0)}}, {maneuver: {type: 'arrive', location: P(2000)}}]}]};

async function net(handler, fn) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async u => { calls.push(String(u)); return handler(String(u)); };
  try { return await fn(calls); } finally { globalThis.fetch = original; }
}
const ok = body => ({ok: true, status: 200, json: async () => body});
const withToken = async fn => { const t = SERVICES.mapbox.token; SERVICES.mapbox.token = 'pk.test'; try { return await fn(); } finally { SERVICES.mapbox.token = t; } };
const A = [39, -94], B = [39 + 2000 * M, -94];

test('no token: OSRM as before, no traffic claimed', async () => {
  assert.equal(trafficConfigured(), false);
  await net(() => ok({code: 'Ok', routes: [osrmRaw]}), async calls => {
    const set = await providerRoute({origin: A, destination: B});
    assert.match(calls[0], /router\.project-osrm\.org/);
    assert.equal(set.trafficAware, false); assert.equal(set.routes[0].trafficAware, false);
    assert.deepEqual(trafficAhead(set.routes[0], {alongM: 0}), {available: false, delayS: null, segments: []});
  });
});

test('with token: Mapbox driving-traffic, delay and congestion runs along the route', async () => {
  await withToken(() => net(() => ok({code: 'Ok', routes: [mapboxRaw()]}), async calls => {
    const set = await providerRoute({origin: A, destination: B, heading: 90});
    assert.match(calls[0], /api\.mapbox\.com\/directions\/v5\/mapbox\/driving-traffic\//);
    assert.match(calls[0], /annotations=congestion,duration/); assert.match(calls[0], /access_token=pk\.test/);
    const r = set.routes[0];
    assert.equal(set.trafficAware, true); assert.equal(r.trafficAware, true);
    assert.equal(r.durationTypicalS, 180); assert.equal(r.trafficDelayS, 120);
    assert.deepEqual(r.traffic.map(s => [Math.round(s.fromM), Math.round(s.toM), s.level]), [[0, 500, 'low'], [500, 1500, 'heavy'], [1500, 2000, 'severe']]);
    const ahead = trafficAhead(r, {alongM: 1000}, {aheadM: 800});
    assert.equal(ahead.delayS, 60);                                     // half the route left: half the delay
    assert.deepEqual(ahead.segments.map(s => [Math.round(s.fromM), Math.round(s.toM), s.level]), [[0, 500, 'heavy'], [500, 800, 'severe']]);
  }));
});

test('Mapbox failure (bad token, rate limit, outage) falls back to OSRM; cancel does not', async () => {
  for (const status of [401, 429, 503]) {
    await withToken(() => net(u => u.includes('mapbox') ? {ok: false, status, json: async () => ({message: 'x'})} : ok({code: 'Ok', routes: [osrmRaw]}), async calls => {
      const set = await providerRoute({origin: A, destination: B});
      assert.equal(calls.length, 2); assert.equal(set.trafficAware, false); assert.ok(set.trafficError);
    }));
  }
  await withToken(() => net(() => ok({code: 'NoRoute', routes: []}), async calls => {
    await assert.rejects(providerRoute({origin: A, destination: B}), e => e.code === 'no_route');
    assert.equal(calls.length, 1);
  }));
});

test('congestion data that does not line up with the geometry is dropped, not misplaced', async () => {
  const raw = mapboxRaw(); raw.legs[0].annotation.congestion = ['heavy'];
  await withToken(() => net(() => ok({code: 'Ok', routes: [raw]}), async () => {
    const r = (await providerRoute({origin: A, destination: B})).routes[0];
    assert.deepEqual(r.traffic, []); assert.equal(r.trafficDelayS, 120);
  }));
});

// ---------- faster-route offers ----------
const line = (pts, durationS) => { const cumM = [0]; for (let i = 1; i < pts.length; i++) cumM.push(cumM[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * 111195, (pts[i][1] - pts[i - 1][1]) * 86400)); return {geometry: pts, cumM, durationS, trafficAware: true}; };
const cur = line([[39, -94], [39.03, -94]], 600);                                           // straight north
const sameWay = line([[39.005, -94], [39.03, -94]], 700);                                   // same road, now slower
const detour = line([[39.005, -94], [39.005, -93.99], [39.03, -93.99], [39.03, -94]], 420);  // different road
const st = {gps: 'ok', routeState: 'on_route', alongM: 550, remainingM: 2800, remainingS: 520, arrived: false};

test('offer a faster route only when it is clearly different and saves enough', () => {
  const tm = createTrafficMonitor();
  const offer = tm.evaluate(cur, st, {trafficAware: true, routes: [sameWay, detour]});
  assert.equal(offer.route, detour); assert.equal(offer.savingS, 280); assert.equal(offer.comparedWith, 'fresh');
  assert.equal(tm.evaluate(cur, st, {trafficAware: true, routes: [sameWay, line(detour.geometry, 650)]}), null);   // saves nothing
  assert.equal(tm.evaluate(cur, st, {trafficAware: true, routes: [sameWay, line(detour.geometry, 640)]}), null);   // 60 s: below 2 min
  assert.equal(tm.evaluate(cur, st, {trafficAware: true, routes: [sameWay]}), null);                                // nothing different
  assert.equal(tm.evaluate(cur, st, {trafficAware: false, routes: [sameWay, detour]}), null);                       // no real traffic data
});
test('checks are spaced out and paused after the driver declines', () => {
  const tm = createTrafficMonitor({checkEveryMs: 180000, declineCooldownMs: 600000});
  assert.equal(tm.due(0, st, cur), true); tm.checked(0);
  assert.equal(tm.due(60000, st, cur), false); assert.equal(tm.due(180000, st, cur), true);
  tm.decline(180000); assert.equal(tm.due(500000, st, cur), false); assert.equal(tm.due(780000, st, cur), true);
  assert.equal(tm.due(780000, {...st, gps: 'weak'}, cur), false);
  assert.equal(tm.due(780000, {...st, routeState: 'off_route'}, cur), false);
  assert.equal(tm.due(780000, {...st, remainingM: 1500}, cur), false);
  assert.equal(tm.due(780000, st, {...cur, trafficAware: false}), false);
});
test('a check that finds the same way refreshes delay and colours ahead; a different way does not', () => {
  const route = {...line(cur.geometry, 600), trafficDelayS: 60, traffic: [{fromM: 0, toM: 3336, level: 'low'}]};
  const fresh = {...line(sameWay.geometry, 700), trafficDelayS: 240, traffic: [{fromM: 0, toM: 1000, level: 'heavy'}, {fromM: 1000, toM: 2780, level: 'low'}]};
  assert.equal(refreshTraffic(route, st, {trafficAware: true, routes: [detour]}, 1000), false);
  assert.equal(route.liveTraffic, undefined);
  assert.equal(refreshTraffic(route, st, {trafficAware: false, routes: [fresh]}, 1000), false);   // no real traffic data
  assert.equal(refreshTraffic(route, st, {trafficAware: true, routes: [fresh]}, 1000), true);
  assert.equal(route.liveTraffic.at, 1000); assert.equal(route.liveTraffic.remainingS, 700);
  const now = trafficAhead(route, st);
  assert.equal(now.delayS, 240);                                            // fresh delay, not the old 60 s
  assert.deepEqual(now.segments[0], {fromM: 0, toM: 1000, level: 'heavy'}); // fresh runs, placed from the car
  const later = trafficAhead(route, {...st, alongM: 550 + 1393});           // half of what was left
  assert.equal(later.delayS, 120);
  assert.equal(later.segments[0].level, 'low');
  assert.equal(route.geometry, cur.geometry);                               // the route itself is untouched
});
test('Mapbox gets a shorter timeout than the free router, so a slow outage falls back sooner', () => {
  assert.ok(SERVICES.mapbox.timeoutMs > 0 && SERVICES.mapbox.timeoutMs < SERVICES.timeoutMs);
});
test('after a refresh the arrival estimate uses the fresh traffic time', () => {
  const pts = [[39, -94], [39 + 1000 * M, -94], [39 + 2000 * M, -94]];
  const r = {geometry: pts, distanceM: 2000, durationS: 200, trafficAware: true, steps: [{type: 'depart', atM: 0, location: pts[0]}, {type: 'arrive', atM: 2000, location: pts[2]}]};
  const nav = createNavigator(r); const t0 = Date.now();
  const fix = (m, t) => nav.update({lat: 39 + m * M, lon: -94, acc: 5, speed: 15, t}, t);
  fix(0, t0); const a = fix(500, t0 + 30000);
  assert.ok(Math.abs(a.remainingS - 150) < 15, 'before: provider time ' + a.remainingS);
  r.liveTraffic = {at: t0 + 30000, alongM: a.alongM, remainingS: 600, delayS: 450, traffic: []};
  const b = fix(1000, t0 + 60000);
  assert.ok(Math.abs(b.remainingS - 400) < 20, 'after: fresh time scaled ' + b.remainingS);
  nav.setRoute({...r, liveTraffic: undefined});   // a new route starts from its own time again
});

test('departAt asks Mapbox for a forecast (depart_at, UTC); OSRM ignores it and the set says so', async () => {
  const when = Date.UTC(2027, 0, 4, 14, 35, 20);
  await withToken(() => net(() => ok({code: 'Ok', routes: [mapboxRaw()]}), async calls => {
    const set = await providerRoute({origin: A, destination: B, departAt: when});
    assert.match(calls[0], /&depart_at=2027-01-04T14:35:20Z&/);
    assert.equal(set.departAt, when);
    const now = await providerRoute({origin: A, destination: B});
    assert.doesNotMatch(calls[1], /depart_at/); assert.equal(now.departAt, undefined);
  }));
  await net(() => ok({code: 'Ok', routes: [osrmRaw]}), async calls => {
    const set = await providerRoute({origin: A, destination: B, departAt: when});
    assert.doesNotMatch(calls[0], /depart_at/); assert.equal(set.departAt, undefined);
  });
});

import {trafficErrorText, drivingTrafficView} from '../js/ui.js';
test('missing traffic says why', () => {
  assert.equal(trafficErrorText('unauthorized'), 'Mapbox rejected the key for this page');
  assert.equal(trafficErrorText('timeout'), 'Mapbox took too long');
  assert.equal(trafficErrorText('weird'), 'Mapbox error');
  const v = drivingTrafficView({route: {trafficAware: false, trafficError: 'rate_limited'}});
  assert.match(v.label, /Traffic unavailable \(Mapbox request limit reached\)/);
  assert.equal(drivingTrafficView({route: {trafficAware: false}}).label, 'Traffic unavailable · ETA without live traffic');
});
