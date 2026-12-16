import test from 'node:test';
import assert from 'node:assert/strict';
import {buildInstructionModel} from '../js/nav/instruction.js';

const turn={index:2,type:'turn',modifier:'right',atM:1000,name:'Main Street'};
const next={index:3,type:'off_ramp',modifier:'right',atM:1800,name:'I-35'};
const base={
  stepIndex:2,step:turn,nextStep:next,toManeuverM:250,
  remainingM:2400,remainingS:180,etaMs:123456,
  gps:'ok',routeState:'on_route',arrived:false,
};

test('builds current and following maneuver distances without formatting',()=>{
  const model=buildInstructionModel(base,{phase:'prepare',cue:null});
  assert.equal(model.availability,'ready');
  assert.equal(model.current.step,turn);
  assert.equal(model.current.distanceM,250);
  assert.equal(model.current.phase,'prepare');
  assert.equal(model.following.step,next);
  assert.equal(model.following.distanceM,1050);
  assert.equal(model.remainingM,2400);
  assert.equal(model.remainingS,180);
  assert.equal(model.etaMs,123456);
});

test('attaches a cue stage only when it belongs to the current maneuver',()=>{
  const matching={stepIndex:2,step:turn,stage:'now'};
  assert.equal(buildInstructionModel(base,{phase:'imminent',cue:matching}).current.cueStage,'now');
  const stale={stepIndex:1,step:turn,stage:'now'};
  assert.equal(buildInstructionModel(base,{phase:'imminent',cue:stale}).current.cueStage,null);
});

test('recognizes an equivalent cloned cue step for the same maneuver',()=>{
  const cue={stepIndex:2,step:{...turn},stage:'prepare'};
  assert.equal(buildInstructionModel(base,{cue}).current.cueStage,'prepare');
});

test('weak GPS keeps maneuver data but marks the model as GPS weak',()=>{
  const model=buildInstructionModel({...base,gps:'weak'});
  assert.equal(model.availability,'gps_weak');
  assert.equal(model.reliable,false);
  assert.equal(model.current.distanceM,250);
});

test('lost GPS takes precedence over route uncertainty',()=>{
  const model=buildInstructionModel({...base,gps:'lost',routeState:'uncertain'});
  assert.equal(model.availability,'gps_lost');
});

test('uncertain route state suppresses ready status',()=>{
  const model=buildInstructionModel({...base,routeState:'uncertain'});
  assert.equal(model.availability,'checking_route');
  assert.equal(model.reliable,false);
});

test('off-route state is surfaced distinctly',()=>{
  const model=buildInstructionModel({...base,routeState:'off_route'});
  assert.equal(model.availability,'off_route');
  assert.equal(model.reliable,false);
});

test('arrival state takes precedence and remains explicit',()=>{
  const model=buildInstructionModel({...base,arrived:true});
  assert.equal(model.availability,'arrived');
  assert.equal(model.arrived,true);
});

test('missing next maneuver does not invent a following distance',()=>{
  const model=buildInstructionModel({...base,nextStep:null});
  assert.equal(model.following,null);
});

test('missing or inconsistent step distances return null following distance',()=>{
  const model=buildInstructionModel({...base,nextStep:{...next,atM:900}});
  assert.equal(model.following.distanceM,null);
  const missing=buildInstructionModel({...base,toManeuverM:NaN});
  assert.equal(missing.current.distanceM,null);
  assert.equal(missing.following.distanceM,null);
});

test('missing maneuver and distance report unavailable',()=>{
  const model=buildInstructionModel({...base,step:null,toManeuverM:null});
  assert.equal(model.availability,'unavailable');
  assert.equal(model.current,null);
});

test('invalid numeric summaries are normalized to null',()=>{
  const model=buildInstructionModel({...base,remainingM:Infinity,remainingS:-1,etaMs:NaN});
  assert.equal(model.remainingM,null);
  assert.equal(model.remainingS,null);
  assert.equal(model.etaMs,null);
});

test('unknown GPS and route values are represented safely',()=>{
  const model=buildInstructionModel({...base,gps:'stale',routeState:'drifting'});
  assert.equal(model.gps,'unknown');
  assert.equal(model.routeState,'unknown');
  assert.equal(model.availability,'gps_weak');
});
