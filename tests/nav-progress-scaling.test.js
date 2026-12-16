import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';

const geometry = [[38, -94], [38.001, -94], [38.002, -94]];

test('remaining distance and ETA preserve provider totals when geometry length differs', () => {
  // Geometry measures about 222m, while the provider reports a 444m route
  // and a 1200s duration. Progress is measured along geometry, then applied
  // proportionally to the provider totals; it is not a replacement estimate.
  const route = {
    id: 'provider-vs-geometry',
    provider: 'test',
    trafficAware: false,
    distanceM: 444,
    durationS: 1200,
    geometry,
    steps: [
      {type: 'depart', atM: 0},
      {type: 'arrive', atM: 222},
    ],
  };
  const nav = createNavigator(route, {arriveRadiusM: 1});
  const state = nav.update({
    lat: 38.001,
    lon: -94,
    acc: 5,
    speed: 5,
    t: 1000,
  }, 1000);

  assert.ok(Math.abs(state.alongM - 111) < 2);
  assert.ok(Math.abs(state.remainingM - 222) < 2);
  assert.ok(Math.abs(state.remainingS - 600) < 2);
});
