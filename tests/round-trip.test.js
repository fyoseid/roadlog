// Claude: round trips (Phase 3B): out-and-back on the same road must not "arrive" at the start,
// must keep the turnaround stop when rerouting, and must stay out of one-way destination times.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
import {remainingStops} from '../js/reroute.js';
import {planRoutes, roundTripPlan} from '../js/routing.js';
import {destinationStats, predictTrip} from '../js/stats.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195;
const P = k => [-94, 39 + k * M];
const step = (type, k, extra = {}) => ({maneuver: {type, location: P(k), ...extra}, distance: 0, duration: 0, name: 'Main St'});
// out 1 km north, U-turn at the destination, back 1 km on the same road
const coords = [...Array.from({length: 11}, (_, i) => P(i * 100)), ...Array.from({length: 10}, (_, i) => P(900 - i * 100))];
const raw = {distance: 2000, duration: 160, geometry: {coordinates: coords},
  legs: [
    {distance: 1000, duration: 80, steps: [step('depart', 0), step('arrive', 1000)]},
    {distance: 1000, duration: 80, steps: [step('depart', 1000, {modifier: 'uturn'}), step('arrive', 0)]},
  ]};
const dest = [39 + 1000 * M, -94], start = [39, -94];
async function loopSet() {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ok: true, json: async () => ({code: 'Ok', routes: [raw]})});
  try { return await planRoutes(roundTripPlan({origin: start, destination: dest}), {alternatives: false}); }
  finally { globalThis.fetch = original; }
}

test('round trip: destination becomes the turnaround stop and the route ends at the start', async () => {
  const set = await loopSet(), r = set.routes[0];
  assert.equal(r.roundTrip, true);
  assert.deepEqual(r.stops, [dest]);
  assert.ok(Math.abs(r.cumM.at(-1) - 2000) < 2);
});

test('round trip: starting at the start does not count as arriving; arriving needs the full loop', async () => {
  const r = (await loopSet()).routes[0], nav = createNavigator(r, NAV);
  let t = Date.now(), arrivedEarly = false, s;
  const fix = (k, heading) => { t += 1000; return nav.update({lat: 39 + k * M, lon: -94, acc: 5, speed: 12.5, heading, t}, t); };
  for (let k = 0; k <= 1000; k += 12.5) { s = fix(k, 0); if (s.arrived) arrivedEarly = true; }
  assert.equal(arrivedEarly, false, 'no arrival on the way out');
  assert.ok(s.alongM > 900 && s.alongM < 1100, `at turnaround alongM=${s.alongM}`);
  for (let k = 1000; k >= 0; k -= 12.5) s = fix(k, 180);
  assert.ok(s.alongM > 1900, `back at start alongM=${s.alongM}`);
  for (let i = 0; i < 3; i++) s = fix(0, 180);
  assert.equal(s.arrived, true);
});

test('round trip: before the turnaround, rerouting keeps the turnaround stop', async () => {
  const r = (await loopSet()).routes[0], nav = createNavigator(r, NAV);
  let t = Date.now(), s;
  const fix = (k, heading) => { t += 1000; return nav.update({lat: 39 + k * M, lon: -94, acc: 5, speed: 12.5, heading, t}, t); };
  for (let k = 0; k <= 400; k += 12.5) s = fix(k, 0);
  assert.deepEqual(remainingStops(r, s), [dest], 'heading out: turnaround still ahead');
  for (let k = 400; k <= 1000; k += 12.5) s = fix(k, 0);
  for (let k = 1000; k >= 500; k -= 12.5) s = fix(k, 180);
  assert.deepEqual(remainingStops(r, s), [], 'heading back: only the start is left');
});

test('round trip: loops stay out of one-way destination times and predictions', () => {
  const mk = (s, extra = {}) => ({kind: 'real', dest: {lat: dest[0], lon: dest[1]}, elapsedS: s, arrivedAt: Date.now(), departHour: 8, departDow: 2, ...extra});
  const trips = [mk(600), mk(2400, {roundTrip: true})];
  const st = destinationStats(trips, dest[0], dest[1]);
  assert.ok(JSON.stringify(st).indexOf('2400') === -1, 'loop time not used');
  const p = predictTrip(trips, dest[0], dest[1], new Date(2026, 11, 15, 8), 600);
  assert.ok(!p || JSON.stringify(p).indexOf('2400') === -1);
});

test('round trip: too many stops is refused with a clear code', () => {
  const many = Array.from({length: 30}, (_, i) => [39 + i * M, -94]);
  assert.throws(() => roundTripPlan({origin: start, destination: dest, stops: many}), e => e.code === 'too_many_stops');
});

test('round trip: the turnaround stop is called by its place name', async () => {
  const {markRoundTrip, stepText} = await import('../js/routing.js');
  const set = markRoundTrip(await loopSet(), 'Grandma');
  const w = set.routes[0].steps.find(s => s.type === 'waypoint');
  assert.equal(stepText(w, 'your start'), 'Arrive at Grandma');
  assert.equal(stepText(set.routes[0].steps.at(-1), 'your start'), 'Arrive at your start');
});
