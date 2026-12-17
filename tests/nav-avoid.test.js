// Avoid highways / tolls / ferries (Claude, navigation engine).
import test from 'node:test';
import assert from 'node:assert/strict';
import {route, AVOID_TYPES} from '../js/nav/provider.js';
import {rerouteRoutes} from '../js/routing.js';
import {SERVICES} from '../js/config.js';

const M = 1 / 111195, P = k => [-94, 39 + k * M];
const raw = {distance: 2000, duration: 200, duration_typical: 180, geometry: {coordinates: [P(0), P(1000), P(2000)]},
  legs: [{annotation: {congestion: ['low', 'low']}, steps: [{maneuver: {type: 'depart', location: P(0)}}, {maneuver: {type: 'arrive', location: P(2000)}}]}]};
const A = [39, -94], B = [39 + 2000 * M, -94];
const ok = body => ({ok: true, status: 200, json: async () => body});
async function net(handler, fn) {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async u => { calls.push(String(u)); return handler(String(u)); };
  try { return await fn(calls); } finally { globalThis.fetch = original; }
}
async function token(value, fn) { const t = SERVICES.mapbox.token; SERVICES.mapbox.token = value; try { return await fn(); } finally { SERVICES.mapbox.token = t; } }

test('avoid choices go to Mapbox as exclude and are recorded on the set and each route', () => token('pk.test', () =>
  net(() => ok({code: 'Ok', routes: [raw]}), async calls => {
    const set = await route({origin: A, destination: B, avoid: ['toll', 'motorway', 'toll']});
    assert.match(calls[0], /exclude=toll,motorway(&|$)/);
    assert.deepEqual(set.avoid, ['toll', 'motorway']); assert.deepEqual(set.avoidRequested, ['toll', 'motorway']);
    assert.deepEqual(set.routes[0].avoidRequested, ['toll', 'motorway']); assert.equal(set.avoidRelaxed, undefined);
  })));
test('no avoid: no exclude parameter', () => token('pk.test', () =>
  net(() => ok({code: 'Ok', routes: [raw]}), async calls => {
    await route({origin: A, destination: B}); assert.doesNotMatch(calls[0], /exclude=/);
  })));
test('unknown avoid types are refused before any request', () => token('pk.test', () =>
  net(() => ok({code: 'Ok', routes: [raw]}), async calls => {
    await assert.rejects(route({origin: A, destination: B, avoid: ['dirt']}), TypeError);
    assert.equal(calls.length, 0); assert.deepEqual(AVOID_TYPES, ['motorway', 'toll', 'ferry']);
  })));
test('if no road avoids them, the normal route comes back marked avoidRelaxed', () => token('pk.test', () =>
  net(u => ok(/exclude=/.test(u) ? {code: 'NoRoute', message: 'none'} : {code: 'Ok', routes: [raw]}), async calls => {
    const set = await route({origin: A, destination: B, avoid: ['ferry']});
    assert.equal(calls.length, 2); assert.doesNotMatch(calls[1], /exclude=/);
    assert.equal(set.avoidRelaxed, true); assert.deepEqual(set.avoid, []); assert.deepEqual(set.avoidRequested, ['ferry']);
    assert.equal(set.routes[0].avoidRelaxed, true);
  })));
test('without Mapbox nothing can be avoided: OSRM route, avoid [] but the request is kept', () => token('', () =>
  net(() => ok({code: 'Ok', routes: [raw]}), async calls => {
    const set = await route({origin: A, destination: B, avoid: ['motorway']});
    assert.equal(set.provider, 'osrm'); assert.doesNotMatch(calls[0], /exclude=/);
    assert.deepEqual(set.avoid, []); assert.deepEqual(set.avoidRequested, ['motorway']);
  })));
test('reroutes keep the avoid choices', () => token('pk.test', () =>
  net(() => ok({code: 'Ok', routes: [raw]}), async calls => {
    await rerouteRoutes(A, B, {heading: 0, avoid: ['toll']});
    assert.match(calls[0], /exclude=toll/);
  })));
