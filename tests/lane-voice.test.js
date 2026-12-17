import test from 'node:test';
import assert from 'node:assert/strict';
import {laneHint, cueText} from '../js/routing.js';
const ln = pattern => [...pattern].map(c => ({dirs: ['straight'], valid: c === 'X'}));
test('lane advice wording', () => {
  assert.equal(laneHint(ln('XX...')), 'Use the left two lanes');
  assert.equal(laneHint(ln('...X')), 'Use the right lane');
  assert.equal(laneHint(ln('X..')), 'Use the left lane');
  assert.equal(laneHint(ln('.XXX.')), 'Use the middle three lanes');
  assert.equal(laneHint(ln('.X.')), 'Use the middle lane');
  assert.equal(laneHint(ln('X.X')), '');       // not side by side
  assert.equal(laneHint(ln('XXX')), '');       // every lane works
  assert.equal(laneHint(null), '');
});
test('early cues add the lane advice; the "now" cue does not', () => {
  const step = {type: 'off_ramp', modifier: 'slight_right', name: '', exits: '225', destinations: '75th Street', lanes: ln('...X')};
  const early = cueText({stage: 'prepare', distanceM: 800, step}, 'Home');
  assert.match(early, /^In .+\. Use the right lane$/);
  assert.doesNotMatch(cueText({stage: 'now', distanceM: 30, step}, 'Home'), /lane/);
});
