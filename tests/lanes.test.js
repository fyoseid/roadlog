// Lane guidance (Claude): lane data per maneuver and the banner's lane row.
import test from 'node:test';
import assert from 'node:assert/strict';
import {stepLanes} from '../js/nav/provider.js';
import {laneRow} from '../js/ui.js';

const L = (ind, valid) => ({indications: ind, valid});
test('lanes approaching the maneuver, left to right, with which ones work', () => {
  const lanes = stepLanes({intersections: [{lanes: [L(['left'], true), L(['left'], true), L(['straight'], false), L(['straight', 'slight right'], false), L(['none'], false)]}]});
  assert.deepEqual(lanes.map(l => [l.dirs.join('/'), l.valid]), [['left', true], ['left', true], ['straight', false], ['straight/slight_right', false], ['straight', false]]);
});
test('nothing to show when every lane works, none does, or there is no lane data', () => {
  assert.equal(stepLanes({intersections: [{lanes: [L(['straight'], true), L(['straight'], true)]}]}), null);
  assert.equal(stepLanes({intersections: [{lanes: [L(['straight'], false), L(['right'], false)]}]}), null);
  assert.equal(stepLanes({intersections: [{}]}), null);
  assert.equal(stepLanes({}), null);
  assert.equal(stepLanes({intersections: [{lanes: [L(['left'], true)]}]}), null);   // a single lane: no choice
});
test('lane row: one arrow per lane, usable lanes highlighted, a spoken summary', () => {
  const html = laneRow([{dirs: ['left'], valid: true}, {dirs: ['straight'], valid: false}, {dirs: ['straight', 'slight_right'], valid: false}]);
  assert.equal((html.match(/class="lane/g) || []).length, 3);
  assert.equal((html.match(/class="lane ok"/g) || []).length, 1);
  assert.match(html, /Use the highlighted lane/);
  assert.equal(laneRow(null), '');
});
