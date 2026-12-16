// Checks every trip number with made-up GPS feeds. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {createTracker} from '../js/tracker.js';
import {destinationStats, timePattern, lifetime} from '../js/stats.js';
import {migrateV1, tripDuration} from '../js/store.js';

const M = 1 / 111195;                      // degrees latitude per metre
const fix = (t, northM, speed, acc = 5) => ({lat: 40 + northM * M, lon: -75, acc, speed, t: t * 1000});

test('steady 20 m/s for 60 s: distance, times, averages', () => {
  const tr = createTracker(0);
  for (let t = 0; t <= 60; t++) tr.push(fix(t, t * 20, 20));
  const s = tr.summary(60000);
  assert.ok(Math.abs(s.distanceM - 1200) < 2, 'distance ' + s.distanceM);
  assert.equal(s.elapsedS, 60);
  assert.equal(s.movingS, 60);
  assert.ok(Math.abs(s.avgSpeedMs - 20) < 0.1);
  assert.ok(Math.abs(s.movingAvgMs - 20) < 0.1);
  assert.equal(s.maxSpeedMs, 20);
});

test('a stop counts in elapsed time but not moving time; jitter adds no distance', () => {
  const tr = createTracker(0);
  let t = 0;
  for (; t <= 30; t++) tr.push(fix(t, t * 10, 10));              // 300 m in 30 s
  for (let i = 1; i <= 60; i++) tr.push(fix(t + i, 300 + (i % 2 ? 4 : -4), 0)); // parked 60 s, GPS wobbles ±4 m
  const s = tr.summary((t + 60) * 1000);
  assert.ok(Math.abs(s.distanceM - 300) < 2, 'distance ' + s.distanceM);
  assert.equal(s.movingS, 30);
  assert.ok(Math.abs(s.avgSpeedMs - 300 / 90) < 0.05, 'overall avg uses all 90 s');
  assert.ok(Math.abs(s.movingAvgMs - 10) < 0.05, 'moving avg uses 30 s');
});

test('a single GPS spike does not set a top speed record', () => {
  const tr = createTracker(0);
  for (let t = 0; t <= 20; t++) tr.push(fix(t, t * 15, t === 10 ? 60 : 15));
  assert.equal(tr.summary(20000).maxSpeedMs, 15);
});

test('a teleporting fix is rejected and adds no distance', () => {
  const tr = createTracker(0);
  for (let t = 0; t <= 10; t++) tr.push(fix(t, t * 10, 10));
  const r = tr.push(fix(11, 5000, 10));
  assert.equal(r.why, 'jump');
  tr.push(fix(12, 120, 10));
  assert.ok(Math.abs(tr.summary(12000).distanceM - 120) < 2);
});

test('inaccurate and duplicate fixes are ignored', () => {
  const tr = createTracker(0);
  tr.push(fix(0, 0, 10));
  assert.equal(tr.push(fix(1, 10, 40, 80)).why, 'accuracy');
  assert.equal(tr.push(fix(0.2, 2, 10)).why, 'duplicate');
  tr.push(fix(1, 10, 10)); tr.push(fix(2, 20, 10)); tr.push(fix(3, 30, 10));
  const s = tr.summary(3000);
  assert.equal(s.rejected.accuracy, 1); assert.equal(s.rejected.duplicate, 1);
  assert.ok(s.maxSpeedMs <= 10);
});

test('phones without a speed reading: speed comes from position changes', () => {
  const tr = createTracker(0);
  for (let t = 0; t <= 10; t++) tr.push(fix(t * 2, t * 50, null));  // 25 m/s
  const s = tr.summary(20000);
  assert.ok(Math.abs(s.maxSpeedMs - 25) < 0.5, 'max ' + s.maxSpeedMs);
  assert.ok(Math.abs(s.distanceM - 500) < 2);
});

const trip = (o) => ({kind: 'real', dest: {name: 'Gym', lat: 40, lon: -75}, distanceM: 10000, departedAt: o.at, arrivedAt: o.at + o.s * 1000, elapsedS: o.s, simulatedS: null, movingS: o.s - 60, avgSpeedMs: 10000 / o.s, movingAvgMs: 10000 / (o.s - 60), maxSpeedMs: o.max ?? 25, departHour: o.h ?? 8, departDow: o.d ?? 2, ...o});

test('destination stats: last, average, fastest, visits', () => {
  const list = [trip({at: 1e7, s: 900}), trip({at: 2e7, s: 1200}), trip({at: 3e7, s: 600, max: 30})];
  const st = destinationStats(list, 40.0001, -75);
  assert.equal(st.visits, 3); assert.equal(st.lastS, 600); assert.equal(st.avgS, 900); assert.equal(st.fastestS, 600); assert.equal(st.maxSpeedMs, 30);
  assert.equal(destinationStats(list, 41, -75), null);
});

test('time-of-day comparison needs at least 3 matching trips', () => {
  const tue8 = new Date(2026, 11, 15, 8);
  const two = [trip({at: 1, s: 900}), trip({at: 2, s: 1000})];
  assert.equal(timePattern(destinationStats(two, 40, -75), tue8), null);
  const three = [...two, trip({at: 3, s: 1100})];
  assert.equal(timePattern(destinationStats(three, 40, -75), tue8).avgS, 1000);
});

test('demo trips use simulated time; lifetime numbers only see the list they are given', () => {
  const demo = {...trip({at: 5, s: 50}), kind: 'demo', simulatedS: 400};
  assert.equal(tripDuration(demo), 400);
  const real = [trip({at: 1, s: 900})];
  const lt = lifetime(real);
  assert.equal(lt.trips, 1); assert.equal(lt.timeS, 900);
});

test('v1 trips migrate without mixing demo and real time', () => {
  const [r, d] = migrateV1([
    {id: 'a', destName: 'A', destSub: '', lat: 1, lon: 2, startedAt: 0, endedAt: 900000, durationS: 900, distanceM: 1000, topSpeedMs: 20, avgSpeedMs: 1.1, plannedS: 800},
    {id: 'b', destName: 'A', destSub: '', lat: 1, lon: 2, startedAt: 0, endedAt: 60000, durationS: 2880, distanceM: 1000, topSpeedMs: 20, avgSpeedMs: 1, plannedS: 800, demo: true}]);
  assert.equal(r.kind, 'real'); assert.equal(r.elapsedS, 900); assert.equal(r.simulatedS, null);
  assert.equal(d.kind, 'demo'); assert.equal(d.simulatedS, 2880); assert.equal(d.elapsedS, null);
});
