import test from 'node:test';
import assert from 'node:assert/strict';
import {matchPosition} from '../js/nav/matching.js';
const route={geometry:[[38,-94],[38.001,-94],[38.002,-94]],cumM:[0,111,222]};
test('matches nearest segment using contract geometry and returns bearing',()=>{const m=matchPosition(route,[38.0005,-94.0001]);assert.equal(m.segmentIndex,0);assert.ok(m.distanceM>0&&m.distanceM<10);assert.ok(m.alongM>40&&m.alongM<70);assert.ok(Number.isFinite(m.bearing));});
test('rejects invalid geometry and coordinates',()=>{assert.throws(()=>matchPosition({geometry:[[1,2]]},[1,2]),/at least two/);assert.throws(()=>matchPosition(route,[91,0]),/valid/);});

test('uses travel heading to disambiguate overlapping outbound and return legs',()=>{
  const geometry=[
    [38,-94],[38.001,-94],[38.002,-94],
    [38.001,-94],[38,-94]
  ];
  const outbound=matchPosition({geometry},[38.0015,-94],{previousSegmentIndex:1,preferForward:true,heading:180});
  assert.equal(outbound.segmentIndex,2);
  assert.ok(Math.abs(outbound.bearing-180)<5,'return bearing '+outbound.bearing);
});
test('keeps nearest-road selection when heading-compatible leg is materially farther away',()=>{
  const geometry=[
    [38,-94],[38.001,-94],
    [38,-93.9997],[38.001,-93.9997]
  ];
  const m=matchPosition({geometry},[38.0005,-94],{heading:0,headingWindowM:8});
  assert.equal(m.segmentIndex,0);
});
