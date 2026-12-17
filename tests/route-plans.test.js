// Reverse, round trip, fastest/shortest labels, and personal trip-time prediction (Claude, engine).
import test from 'node:test';
import assert from 'node:assert/strict';
import {reversePlan, roundTripPlan, planRoutes, labelRoutes} from '../js/routing.js';
import {predictTrip} from '../js/stats.js';
import {SERVICES} from '../js/config.js';
SERVICES.mapbox.token = '';

const A = [39, -94], B = [39.02, -94], S1 = [39.01, -94.01], S2 = [39.015, -94.02];
test('reverse swaps the ends and reverses the stops', () => {
  assert.deepEqual(reversePlan({origin: A, destination: B, stops: [S1, S2]}), {origin: B, destination: A, stops: [S2, S1]});
});
test('round trip comes back to the start with the destination as the last stop', () => {
  assert.deepEqual(roundTripPlan({origin: A, destination: B, stops: [S1]}), {origin: A, destination: A, stops: [S1, B], roundTrip: true});
  assert.throws(() => roundTripPlan({origin: A, destination: B, stops: Array(8).fill(S1)}), e => e.code === 'too_many_stops');
});
test('a round trip is one request with the destination as a waypoint, marked roundTrip', async () => {
  const M = 1 / 111195, P = k => [-94, 39 + k * M];
  const raw = {distance: 4000, duration: 400, geometry: {coordinates: [P(0), P(2000), P(0)]},
    legs: [{steps: [{maneuver: {type: 'depart', location: P(0)}}, {maneuver: {type: 'arrive', location: P(2000)}}]},
      {steps: [{maneuver: {type: 'depart', location: P(2000)}}, {maneuver: {type: 'arrive', location: P(0)}}]}]};
  const f = globalThis.fetch, calls = []; globalThis.fetch = async u => { calls.push(String(u)); return {ok: true, status: 200, json: async () => ({code: 'Ok', routes: [raw]})}; };
  try {
    const set = await planRoutes(roundTripPlan({origin: A, destination: [39 + 2000 * M, -94]}), {alternatives: false});
    assert.equal(calls.length, 1); assert.equal((calls[0].match(/;/g) || []).length, 2);   // start;destination;start
    assert.equal(set.roundTrip, true); assert.equal(set.routes[0].roundTrip, true);
    assert.deepEqual(set.routes[0].labels, ['fastest']);
  } finally { globalThis.fetch = f; }
});
test('fastest and shortest labels; one route can be both', () => {
  const s = labelRoutes({routes: [{durationS: 600, distanceM: 5000}, {durationS: 660, distanceM: 4200}]});
  assert.deepEqual(s.routes.map(r => r.labels), [['fastest'], ['shortest']]);
  const t = labelRoutes({routes: [{durationS: 600, distanceM: 4000}, {durationS: 660, distanceM: 4200}]});
  assert.deepEqual(t.routes.map(r => r.labels), [['fastest', 'shortest'], []]);
});
const trip = (min, hour, dow = 2, lat = 38.85) => ({kind: 'real', dest: {lat, lon: -94.83}, elapsedS: min * 60, departHour: hour, departDow: dow});
test('your usual time: median and middle range, same time of day preferred', () => {
  const trips = [trip(10, 8), trip(12, 8), trip(11, 9), trip(30, 8), trip(20, 17), trip(21, 17), trip(22, 18)];
  const morning = predictTrip(trips, 38.85, -94.83, new Date(2026, 11, 15, 8, 0), 9 * 60);   // a Tuesday morning
  assert.equal(morning.scope, 'same_time'); assert.equal(morning.n, 4);
  assert.equal(morning.medianS, 11.5 * 60); assert.equal(morning.confidence, 'low');
  assert.equal(morning.vsRouteS, 2.5 * 60);
  const night = predictTrip(trips, 38.85, -94.83, new Date(2026, 11, 15, 23, 0));
  assert.equal(night.scope, 'all'); assert.equal(night.n, 7); assert.equal(night.vsRouteS, null);
});
test('no prediction from too few trips or from another place', () => {
  assert.equal(predictTrip([trip(10, 8), trip(12, 8)], 38.85, -94.83, new Date(2026, 11, 15, 8)), null);
  assert.equal(predictTrip([trip(10, 8), trip(12, 8), trip(11, 8)], 38.95, -94.83, new Date(2026, 11, 15, 8)), null);
});
