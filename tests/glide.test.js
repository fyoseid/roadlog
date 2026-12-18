import test from 'node:test';
import assert from 'node:assert/strict';
import {createGlide} from '../js/nav/glide.js';

const M = 1 / 111195;
const route = {geometry: [[39, -94], [39 + 1000 * M, -94]], cumM: [0, 1000]};

test('moves along the route between fixes, at most 1 s past the fix', () => {
  const g = createGlide(); g.setRoute(route);
  g.fix({lat: 39 + 100 * M, lon: -94, speedMps: 20, t: 0, alongM: 100});
  assert.equal(g.at(0).alongM, 100);
  assert.equal(g.at(500).alongM, 110);
  assert.equal(g.at(1000).alongM, 120);
  assert.equal(g.at(3000).alongM, 120, 'GPS late: wait at the furthest believable point');
});

test('never drawn backwards when a fix lands behind the glide, but follows a real reverse', () => {
  const g = createGlide(); g.setRoute(route);
  g.fix({lat: 0, lon: 0, speedMps: 20, t: 0, alongM: 100}); g.at(1000);           // shown at 120
  g.fix({lat: 0, lon: 0, speedMps: 0, t: 1000, alongM: 115});
  assert.equal(g.at(1000).alongM, 120);
  g.fix({lat: 0, lon: 0, speedMps: 0, t: 2000, alongM: 60});
  assert.equal(g.at(2000).alongM, 60);
});

test('off the route: the raw fix, unchanged', () => {
  const g = createGlide(); g.setRoute(route);
  g.fix({lat: 39.5, lon: -94.5, speedMps: 20, t: 0, alongM: null});
  assert.deepEqual(g.at(800), {lat: 39.5, lon: -94.5, alongM: null});
  assert.equal(createGlide().at(0), null);
});

test('stops at the route end', () => {
  const g = createGlide(); g.setRoute(route);
  g.fix({lat: 0, lon: 0, speedMps: 30, t: 0, alongM: 990});
  assert.equal(g.at(1000).alongM, 1000);
});
