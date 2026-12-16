import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteProgress} from '../js/nav/progress.js';

const route = {
  coords: [[38.0000, -94.0000], [38.0010, -94.0000], [38.0020, -94.0000]],
  duration: 600,
};

test('tracks progress, remaining distance and proportional ETA', () => {
  const nav = createRouteProgress(route, {arriveRadiusM: 5});
  const result = nav.update([38.0010, -94.0000], {accuracyM: 5, timestamp: 1000});
  assert.equal(result.accepted, true);
  assert.ok(result.progressM > 90 && result.progressM < 120);
  assert.ok(result.remainingM > 100 && result.remainingM < 130);
  assert.ok(result.remainingDurationS > 250 && result.remainingDurationS < 350);
});

test('does not regress progress when GPS briefly moves backwards', () => {
  const nav = createRouteProgress(route, {backtrackToleranceM: 10});
  nav.update([38.0012, -94.0000], {accuracyM: 5, timestamp: 1000});
  const before = nav.snapshot().progressM;
  const after = nav.update([38.0007, -94.0000], {accuracyM: 5, timestamp: 2000});
  assert.ok(after.progressM >= before);
});

test('requires consecutive off-route fixes and enforces reroute cooldown', () => {
  const nav = createRouteProgress(route, {offRouteM: 50, offRouteFixes: 2, rerouteCooldownMs: 5000});
  const first = nav.update([38.0010, -94.0020], {accuracyM: 5, timestamp: 1000});
  assert.equal(first.shouldReroute, false);
  const second = nav.update([38.0011, -94.0020], {accuracyM: 5, timestamp: 2000});
  assert.equal(second.shouldReroute, true);
  assert.equal(second.offRoute, true);
  const third = nav.update([38.0012, -94.0020], {accuracyM: 5, timestamp: 3000});
  assert.equal(third.shouldReroute, false);
  const fourth = nav.update([38.0013, -94.0020], {accuracyM: 5, timestamp: 8000});
  assert.equal(fourth.shouldReroute, true);
});

test('rejects poor accuracy and stale fixes without changing progress', () => {
  const nav = createRouteProgress(route);
  const poor = nav.update([38.0010, -94.0000], {accuracyM: 100, timestamp: 1000});
  assert.equal(poor.reason, 'poor-accuracy');
  const good = nav.update([38.0010, -94.0000], {accuracyM: 5, timestamp: 2000});
  const stale = nav.update([38.0015, -94.0000], {accuracyM: 5, timestamp: 1500});
  assert.equal(stale.reason, 'stale-fix');
  assert.equal(stale.progressM, good.progressM);
});

test('reports GPS loss and recovers on the next accepted fix', () => {
  const nav = createRouteProgress(route);
  assert.equal(nav.markGpsLost().gpsLost, true);
  assert.equal(nav.update([38.0010, -94.0000], {accuracyM: 5, timestamp: 1000}).gpsLost, false);
});
