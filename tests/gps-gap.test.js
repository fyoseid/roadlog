import test from 'node:test';
import assert from 'node:assert/strict';
import {createGapEstimator} from '../js/nav/gap.js';
const st = (alongM, toManeuverM, extra = {}) => ({gps: 'ok', routeState: 'on_route', alongM, toManeuverM, ...extra});
test('during a gap the car keeps moving at its last speed, never past the next maneuver', () => {
  const g = createGapEstimator();
  g.note(st(1000, 800), 20, 0);
  assert.deepEqual(g.estimate(10000), {alongM: 1200, toManeuverM: 600, ageS: 10});
  assert.equal(g.estimate(60000 - 15001).alongM, 1770);   // capped 30 m before the maneuver at 1800
});
test('nothing is estimated when stopped, too long, off route, or without a good fix', () => {
  const g = createGapEstimator();
  g.note(st(1000, 800), 1, 0); assert.equal(g.estimate(5000), null);          // stopped / crawling
  g.note(st(1000, 800), 20, 0); assert.equal(g.estimate(46000), null);        // gap too long
  g.note(st(1000, 800, {routeState: 'off_route'}), 20, 0); assert.equal(g.estimate(5000), null);
  g.note(st(1000, 800, {gps: 'weak'}), 20, 0); assert.equal(g.estimate(5000), null);
  g.note(st(1000, 800), 20, 0); g.reset(); assert.equal(g.estimate(5000), null);
});
