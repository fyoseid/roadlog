import test from 'node:test';
import assert from 'node:assert/strict';
import {createGuidance} from '../js/nav/guidance.js';

const turn = {index:1,type:'turn',modifier:'right',atM:1000,name:'Main Street'};
const state = (distance, overrides={}) => ({
  stepIndex:1, step:turn, toManeuverM:distance, gps:'ok', routeState:'on_route',
  ...overrides,
});

test('announces advance, prepare, and now thresholds once in order',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(1000)).cue,null);
  assert.equal(guidance.update(state(790)).cue.stage,'advance');
  assert.equal(guidance.update(state(280)).cue.stage,'prepare');
  assert.equal(guidance.update(state(45)).cue.stage,'now');
  assert.equal(guidance.update(state(20)).cue,null);
});

test('a large GPS distance jump emits only the most urgent reached cue',()=>{
  const guidance=createGuidance();
  const result=guidance.update(state(25));
  assert.equal(result.cue.stage,'now');
  assert.equal(guidance.update(state(700)).cue,null,'must not replay skipped earlier cues');
});

test('unreliable GPS pauses cues without consuming them',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(250,{gps:'weak'})).cue,null);
  assert.equal(guidance.update(state(250)).cue.stage,'prepare');
});

test('uncertain and off-route matches pause voice cues',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(40,{routeState:'uncertain'})).cue,null);
  assert.equal(guidance.update(state(40,{routeState:'off_route'})).cue,null);
  assert.equal(guidance.update(state(40)).cue.stage,'now');
});

test('a new maneuver gets a fresh cue sequence',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(700)).cue.stage,'advance');
  const next={...turn,index:2,type:'fork',atM:2000};
  const result=guidance.update(state(700,{stepIndex:2,step:next}));
  assert.equal(result.cue.stage,'advance');
  assert.equal(result.cue.step,next);
});

test('arrival cue is emitted once at the imminent threshold',()=>{
  const guidance=createGuidance();
  const arrive={index:2,type:'arrive',atM:2000};
  const input=state(50,{stepIndex:2,step:arrive});
  assert.equal(guidance.update(input).cue.stage,'arrive');
  assert.equal(guidance.update(input).cue,null);
});

test('depart steps do not produce turn announcements',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(0,{step:{...turn,type:'depart'}})).cue,null);
});

test('thresholds must be ordered from farthest to nearest',()=>{
  assert.throws(()=>createGuidance({advanceM:100,prepareM:200,nowM:50}),/thresholds/);
});

test('reset allows a route replay to announce the same maneuver again',()=>{
  const guidance=createGuidance();
  assert.equal(guidance.update(state(790)).cue.stage,'advance');
  guidance.reset();
  assert.equal(guidance.update(state(790)).cue.stage,'advance');
});

test('adaptive thresholds extend announcement lead at highway speeds',()=>{
  const guidance=createGuidance();
  const slow=guidance.update(state(600),{speedMps:10});
  assert.equal(slow.thresholds.advanceM,400);
  assert.equal(slow.cue,null);
  guidance.reset();
  const highway=guidance.update(state(600),{speedMps:30});
  assert.equal(highway.thresholds.advanceM,1050);
  assert.equal(highway.thresholds.prepareM,360);
  assert.equal(highway.thresholds.nowM,75);
  assert.equal(highway.cue.stage,'advance');
});

test('adaptive thresholds are capped and remain correctly ordered',()=>{
  const guidance=createGuidance();
  const result=guidance.update(state(1200),{speedMps:100});
  assert.deepEqual(result.thresholds,{advanceM:1400,prepareM:500,nowM:100});
  assert.ok(result.thresholds.advanceM>=result.thresholds.prepareM);
  assert.ok(result.thresholds.prepareM>=result.thresholds.nowM);
});

test('adaptive thresholds can be disabled for deterministic fixed-distance cues',()=>{
  const guidance=createGuidance();
  const result=guidance.update(state(600),{speedMps:30,adaptive:false});
  assert.deepEqual(result.thresholds,{advanceM:800,prepareM:300,nowM:60});
  assert.equal(result.cue.stage,'advance');
});

test('missing or zero speed preserves configured fixed thresholds',()=>{
  const guidance=createGuidance();
  assert.deepEqual(guidance.update(state(790)).thresholds,{advanceM:800,prepareM:300,nowM:60});
  assert.deepEqual(guidance.update(state(790),{speedMps:0}).thresholds,{advanceM:800,prepareM:300,nowM:60});
});
