import test from 'node:test';
import assert from 'node:assert/strict';
import {createSpeedWatch} from '../js/nav/speeding.js';
const mph = v => v / 2.236936;
test('turns on only after a few seconds clearly over a known limit, and off once back near it', () => {
  const w = createSpeedWatch();
  assert.equal(w.update({speedMs: mph(42), limitMph: 35, t: 0}).over, false);      // 7 over, just started
  assert.equal(w.update({speedMs: mph(42), limitMph: 35, t: 2000}).over, false);
  assert.deepEqual(w.update({speedMs: mph(42), limitMph: 35, t: 3000}), {over: true, byMph: 7});
  assert.equal(w.update({speedMs: mph(38), limitMph: 35, t: 4000}).over, true);    // 3 over: still on (hysteresis)
  assert.equal(w.update({speedMs: mph(36), limitMph: 35, t: 5000}).over, false);   // back near the limit
});
test('a brief spike or a small overage does nothing', () => {
  const w = createSpeedWatch();
  w.update({speedMs: mph(45), limitMph: 35, t: 0}); w.update({speedMs: mph(34), limitMph: 35, t: 1000});
  assert.equal(w.update({speedMs: mph(45), limitMph: 35, t: 3500}).over, false);   // timer restarted
  const v = createSpeedWatch();
  for (let t = 0; t <= 10000; t += 1000) assert.equal(v.update({speedMs: mph(39), limitMph: 35, t}).over, false);
});
test('never over without a known limit, without good GPS, or without a speed', () => {
  const w = createSpeedWatch();
  for (let t = 0; t <= 5000; t += 1000) w.update({speedMs: mph(50), limitMph: 35, t});
  assert.equal(w.update({speedMs: mph(50), limitMph: null, t: 6000}).over, false);
  assert.equal(w.update({speedMs: mph(50), limitMph: 35, gpsOk: false, t: 7000}).over, false);
  assert.equal(w.update({speedMs: undefined, limitMph: 35, t: 8000}).over, false);
});
