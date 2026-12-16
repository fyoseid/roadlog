import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPosition} from '../js/nav/matching.js';

const route = {
  coords: [[38.0000, -94.0000], [38.0010, -94.0000], [38.0020, -94.0000]],
};

test('projects a GPS fix onto the nearest route segment', () => {
  const result = matchPosition(route, [38.0005, -94.0001]);
  assert.equal(result.segmentIndex, 0);
  assert.ok(result.distanceM > 0 && result.distanceM < 10);
  assert.ok(result.alongM > 40 && result.alongM < 70);
});

test('returns a route endpoint projection for a fix beyond the route', () => {
  const result = matchPosition(route, [38.0030, -94.0000]);
  assert.equal(result.segmentIndex, 1);
  assert.ok(result.alongM > 200);
  assert.ok(result.alongM < 230);
});

test('rejects malformed route geometry and positions', () => {
  assert.throws(() => matchPosition({coords: [[1, 2]]}, [1, 2]), /at least two/);
  assert.throws(() => matchPosition(route, [91, 0]), /valid/);
});
