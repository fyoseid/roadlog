// Route parsing, alternatives and provider errors (Claude's part of Phase 1). Run: npm test
// Uses made-up OSRM answers, so it needs no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOsrm, fromOsrm, routes, route, stepText} from '../js/routing.js';

const M = 1 / 111195;
// a straight road north from (40,-75): lon/lat pairs as OSRM sends them
const line = (n, stepM, lon = -75) => Array.from({length: n}, (_, k) => [lon, 40 + k * stepM * M]);
const step = (loc, type, modifier, extra = {}) => ({maneuver: {location: loc, type, modifier, bearing_after: 0, ...extra.m}, distance: 100, duration: 10, name: extra.name || 'Main St'});
const osrmRoute = (coords, dist, dur) => ({distance: dist, duration: dur, geometry: {coordinates: coords},
  legs: [{summary: 'Main St', steps: [step(coords[0], 'depart'), step(coords[5], 'turn', 'slight left'), step(coords[8], 'roundabout', 'right', {m: {exit: 2}}), step(coords.at(-1), 'arrive')]}]});
const answer = (...rs) => ({code: 'Ok', routes: rs});

test('validateOsrm accepts a good answer and rejects bad ones with codes', () => {
  assert.ok(validateOsrm(answer(osrmRoute(line(10, 100), 900, 90))));
  const code = fn => { try { fn(); } catch (e) { return e.code; } return 'none'; };
  assert.equal(code(() => validateOsrm(null)), 'bad_response');
  assert.equal(code(() => validateOsrm({code: 'NoRoute'})), 'no_route');
  assert.equal(code(() => validateOsrm({code: 'Ok', routes: []})), 'bad_response');
  const bad = osrmRoute(line(10, 100), 900, 90); bad.geometry.coordinates[3] = [999, 'x'];
  assert.equal(code(() => validateOsrm(answer(bad))), 'bad_response');
  const noSteps = osrmRoute(line(10, 100), 900, 90); noSteps.legs = [{}];
  assert.equal(code(() => validateOsrm(answer(noSteps))), 'bad_response');
});

test('fromOsrm builds a contract Route: [lat,lon] geometry, cumulative metres, ordered maneuvers, enums', () => {
  const r = fromOsrm(osrmRoute(line(10, 100), 900, 90), 0);
  assert.equal(r.id, 'r0'); assert.equal(r.provider, 'osrm'); assert.equal(r.trafficAware, false);
  assert.deepEqual(r.geometry[0], [40, -75]);
  assert.equal(r.cumM.length, r.geometry.length);
  assert.ok(Math.abs(r.cumM.at(-1) - 900) < 1, 'length ' + r.cumM.at(-1));
  assert.deepEqual(r.steps.map(s => s.type), ['depart', 'turn', 'roundabout', 'arrive']);
  assert.equal(r.steps[1].modifier, 'slight_left');
  assert.equal(r.steps[2].roundaboutExit, 2);
  for (let k = 1; k < r.steps.length; k++) assert.ok(r.steps[k].atM >= r.steps[k - 1].atM, 'atM must not go backwards');
  assert.ok(Math.abs(r.steps[1].atM - 500) < 1);
  assert.ok(Math.abs(r.steps.at(-1).atM - 900) < 1);
  // legacy aliases still present for the demo drive
  assert.equal(r.coords, r.geometry); assert.equal(r.cum, r.cumM); assert.equal(r.steps[1].at, r.steps[1].atM);
  assert.equal(stepText(r.steps[1]), 'Bear left onto Main St');
});

function withFetch(handler, fn) {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, opt) => { calls.push(url); return handler(url, opt, calls.length); };
  return fn(calls).finally(() => { globalThis.fetch = real; });
}
const ok = js => ({ok: true, status: 200, json: async () => js});

test('routes() keeps every alternative the provider returns, best first, and asks for alternatives', () =>
  withFetch(() => ok(answer(osrmRoute(line(10, 100), 900, 90), osrmRoute(line(12, 100, -75.001), 1100, 100), osrmRoute(line(14, 100, -75.002), 1300, 120))), async calls => {
    const set = await routes([40, -75], [40.01, -75]);
    assert.equal(set.routes.length, 3);
    assert.deepEqual(set.routes.map(r => r.id), ['r0', 'r1', 'r2']);
    assert.deepEqual(set.origin, [40, -75]);
    assert.match(calls[0], /alternatives=3/);
    const one = await route([40, -75], [40.01, -75]);
    assert.equal(one.id, 'r0');
    assert.doesNotMatch(calls[1], /alternatives/);
  }));

test('routes() with a single route still works (public OSRM demo usually returns one)', () =>
  withFetch(() => ok(answer(osrmRoute(line(10, 100), 900, 90))), async () => {
    const set = await routes([40, -75], [40.01, -75]);
    assert.equal(set.routes.length, 1);
  }));

test('routes() error codes: no_route is not retried, network is retried once, abort stops it', async () => {
  await withFetch(() => ok({code: 'NoRoute'}), async calls => {
    await assert.rejects(routes([40, -75], [41, -75]), e => e.code === 'no_route');
    assert.equal(calls.length, 1);
  });
  await withFetch((u, o, n) => n === 1 ? Promise.reject(new TypeError('offline')) : ok(answer(osrmRoute(line(10, 100), 900, 90))), async calls => {
    const set = await routes([40, -75], [40.01, -75]);
    assert.equal(calls.length, 2); assert.equal(set.routes.length, 1);
  });
  await withFetch(() => ({ok: false, status: 503, json: async () => ({})}), async calls => {
    await assert.rejects(routes([40, -75], [40.01, -75], {tries: 1}), e => e.code === 'network');
    assert.equal(calls.length, 1);
  });
  await withFetch(() => ({ok: true, status: 200, json: async () => { throw new SyntaxError('x'); }}), async () => {
    await assert.rejects(routes([40, -75], [40.01, -75]), e => e.code === 'bad_response');
  });
  const ctl = new AbortController();
  await withFetch((u, opt) => new Promise((_, rej) => opt.signal.addEventListener('abort', () => rej(new Error('abort')))), async calls => {
    const p = routes([40, -75], [40.01, -75], {signal: ctl.signal});
    setTimeout(() => ctl.abort(), 20);
    await assert.rejects(p, e => e.code === 'aborted');
    assert.equal(calls.length, 1);
  });
});
