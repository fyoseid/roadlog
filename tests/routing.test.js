// routing.js wrappers over the navigation provider, plus instruction wording. Made-up OSRM answers, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {routes, route, stepText} from '../js/routing.js';
import {SERVICES as __S} from '../js/config.js';
// These tests check the no-traffic (OSRM) path; traffic tests set a token themselves.
__S.mapbox.token = '';

const M = 1 / 111195;
const line = (n, stepM, lon = -75) => Array.from({length: n}, (_, k) => [lon, 40 + k * stepM * M]);
const step = (loc, type, modifier, extra = {}) => ({maneuver: {location: loc, type, modifier, bearing_after: 0, ...extra.m}, distance: 100, duration: 10, name: extra.name || 'Main St'});
export const osrmRoute = (coords, dist, dur) => ({distance: dist, duration: dur, geometry: {coordinates: coords},
  legs: [{summary: 'Main St', steps: [step(coords[0], 'depart'), step(coords[5], 'turn', 'slight left'), step(coords[8], 'roundabout', 'right', {m: {exit: 2}}), step(coords.at(-1), 'arrive')]}]});
const answer = (...rs) => ({code: 'Ok', routes: rs});

function withFetch(handler, fn) {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, opt) => { calls.push(url); return handler(url, opt, calls.length); };
  return fn(calls).finally(() => { globalThis.fetch = real; });
}
const ok = js => ({ok: true, status: 200, json: async () => js});

test('routes() keeps every alternative, best first, with fields the app and demo drive read', () =>
  withFetch(() => ok(answer(osrmRoute(line(10, 100), 900, 90), osrmRoute(line(12, 100, -75.001), 1100, 100), osrmRoute(line(14, 100, -75.002), 1300, 120))), async calls => {
    const set = await routes([40, -75], [40.01, -75]);
    assert.deepEqual(set.routes.map(r => r.id), ['r0', 'r1', 'r2']);
    assert.match(calls[0], /alternatives=2/);
    const r = set.routes[0];
    assert.equal(r.trafficAware, false);
    assert.deepEqual(r.geometry[0], [40, -75]);
    assert.ok(r.bounds && r.summary === 'Main St');
    // legacy aliases used by sim.js / mapview.js
    for (const k of ['coords', 'cum', 'distance', 'duration']) assert.ok(r[k] != null, 'alias ' + k);
    for (const k of ['at', 'dist', 'dur', 'said']) assert.ok(r.steps[1][k] != null, 'step alias ' + k);
    assert.equal(stepText(r.steps[1]), 'Bear left onto Main St');
    assert.equal(stepText(r.steps[2]), 'At the roundabout, take the 2nd exit onto Main St');
    const one = await route([40, -75], [40.01, -75]);
    assert.equal(one.id, 'r0');
    assert.match(calls[1], /alternatives=false/);
  }));

test('routes() with a single route still works (public OSRM demo often returns one)', () =>
  withFetch(() => ok(answer(osrmRoute(line(10, 100), 900, 90))), async () => {
    assert.equal((await routes([40, -75], [40.01, -75])).routes.length, 1);
  }));

test('routes() passes the heading for reroutes', () =>
  withFetch(() => ok(answer(osrmRoute(line(10, 100), 900, 90))), async calls => {
    await routes([40, -75], [40.01, -75], {heading: 370});
    assert.match(decodeURIComponent(calls[0]), /bearings=10,45;/);
  }));

test('routes() errors: no_route and bad_response are not retried, network is retried once, abort stops it', async () => {
  await withFetch(() => ok({code: 'NoRoute'}), async calls => {
    await assert.rejects(routes([40, -75], [41, -75]), e => e.code === 'no_route');
    assert.equal(calls.length, 1);
  });
  await withFetch((u, o, n) => n === 1 ? Promise.reject(new TypeError('offline')) : ok(answer(osrmRoute(line(10, 100), 900, 90))), async calls => {
    assert.equal((await routes([40, -75], [40.01, -75])).routes.length, 1);
    assert.equal(calls.length, 2);
  });
  await withFetch(() => ({ok: false, status: 503, json: async () => ({})}), async calls => {
    await assert.rejects(routes([40, -75], [40.01, -75], {tries: 1}), e => e.code === 'network');
    assert.equal(calls.length, 1);
  });
  await withFetch(() => ({ok: true, status: 200, json: async () => { throw new SyntaxError('x'); }}), async calls => {
    await assert.rejects(routes([40, -75], [40.01, -75]), e => e.code === 'bad_response');
    assert.equal(calls.length, 1);
  });
  const bad = osrmRoute(line(10, 100), 900, 90); bad.geometry.coordinates[3] = [999, 'x'];
  await withFetch(() => ok(answer(bad)), async () => {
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
