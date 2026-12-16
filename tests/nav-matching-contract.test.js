import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPosition} from '../js/nav/matching.js';
const route={geometry:[[38,-94],[38.001,-94],[38.002,-94]],cumM:[0,111,222]};
test('matches nearest segment using contract geometry and returns bearing',()=>{const m=matchPosition(route,[38.0005,-94.0001]);assert.equal(m.segmentIndex,0);assert.ok(m.distanceM>0&&m.distanceM<10);assert.ok(m.alongM>40&&m.alongM<70);assert.ok(Number.isFinite(m.bearing));});
test('rejects invalid geometry and coordinates',()=>{assert.throws(()=>matchPosition({geometry:[[1,2]]},[1,2]),/at least two/);assert.throws(()=>matchPosition(route,[91,0]),/valid/);});
