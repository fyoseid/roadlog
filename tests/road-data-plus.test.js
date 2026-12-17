// Claude: railroad crossings and time-based (school zone) speed limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoadInfo, signsOnRoute, limitAt, conditionalLimit, tileQuery, tileKey, createRoadInfo} from '../js/roadinfo.js';

const at = (day, h, m = 0) => { const d = new Date(2026, 11, 13 + day, h, m); return d; };   // Dec 13 2026 is a Sunday (day 0)
test('conditionalLimit: school-zone hours on weekdays', () => {
  const v = '20 mph @ (Mo-Fr 07:00-08:30,14:30-16:00)';
  assert.deepEqual(conditionalLimit(v, at(1, 7, 45)), {limit: 20});        // Monday morning
  assert.deepEqual(conditionalLimit(v, at(3, 15, 0)), {limit: 20});        // Wednesday afternoon
  assert.deepEqual(conditionalLimit(v, at(3, 12, 0)), {limit: undefined}); // midday: base limit
  assert.deepEqual(conditionalLimit(v, at(6, 7, 45)), {limit: undefined}); // Saturday
  assert.deepEqual(conditionalLimit('25 mph @ (Sa,Su); 35 mph @ (22:00-06:00)', at(0, 12)), {limit: 25});
  assert.deepEqual(conditionalLimit('35 mph @ (22:00-06:00)', at(2, 23, 30)), {limit: 35});      // over midnight
  assert.deepEqual(conditionalLimit('35 mph @ (22:00-06:00)', at(2, 5, 59)), {limit: 35});
});
test('conditionalLimit: conditions it cannot check give unknown, never a guess', () => {
  assert.equal(conditionalLimit('20 mph @ (when children are present)', at(1, 8)), null);
  assert.equal(conditionalLimit('20 mph @ wet', at(1, 8)), null);
  assert.equal(conditionalLimit('20 mph @ (school days 07:00-08:00)', at(1, 8)), null);
  assert.equal(conditionalLimit('fast @ (Mo 07:00-08:00)', at(1, 8)), null);
  assert.equal(conditionalLimit('20 mph @ (Mo-Fr 07:00-08:30)', null), null);
});

const M = 1 / 111195;
const geom = [[39, -94], [39.01, -94]];
const road = tags => ({roads: [{id: 1, geometry: geom, tags, bbox: [39, -94, 39.01, -94]}], signs: []});
const fix = date => ({lat: 39.005, lon: -94, acc: 5, speed: 10, heading: 0, t: date.getTime()});
test('limitAt uses the school-zone limit only when it applies, base limit otherwise', () => {
  const info = road({maxspeed: '35 mph', 'maxspeed:conditional': '20 mph @ (Mo-Fr 07:00-08:30)'});
  assert.equal(limitAt(info, fix(at(1, 8)), 'on_route'), 20);
  assert.equal(limitAt(info, fix(at(1, 12)), 'on_route'), 35);
  assert.equal(limitAt(road({maxspeed: '35 mph', 'maxspeed:conditional': '20 mph @ (when flashing)'}), fix(at(1, 12)), 'on_route'), null);
  assert.equal(limitAt(road({maxspeed: '35 mph', 'maxspeed:forward:conditional': '20 mph @ (Mo 07:00-08:00)'}), fix(at(1, 12)), 'on_route'), null);
  assert.equal(limitAt(road({maxspeed: '35 mph'}), fix(at(1, 12)), 'on_route'), 35);
});

test('railroad crossings: parsed with gate info, queried, and reported on the route', () => {
  const route = {geometry: [[39, -94], [39.01, -94]]};
  const info = parseRoadInfo({elements: [
    {type: 'way', id: 1, tags: {highway: 'secondary'}, nodes: [10, 11, 12], geometry: [{lat: 39, lon: -94}, {lat: 39.004, lon: -94}, {lat: 39.01, lon: -94}]},
    {type: 'node', id: 11, lat: 39.004, lon: -94, tags: {railway: 'level_crossing', 'crossing:barrier': 'full'}},
    {type: 'node', id: 99, lat: 39.006, lon: -93.99, tags: {railway: 'level_crossing'}},   // another road, far away
    {type: 'node', id: 98, lat: 39.007, lon: -94, tags: {railway: 'crossing'}},             // pedestrian rail crossing: ignored
  ]});
  assert.deepEqual(info.signs.map(s => [s.id, s.type, s.gates]), [[11, 'level_crossing', true], [99, 'level_crossing', null]]);
  const on = signsOnRoute(route, info.signs);
  assert.equal(on.length, 1); assert.equal(on[0].type, 'level_crossing'); assert.equal(on[0].direction, 'matches'); assert.equal(on[0].gates, true);
  assert.ok(Math.abs(on[0].atM - 0.004 / M) < 1);
  assert.match(tileQuery(tileKey(39, -94)), /node\["railway"="level_crossing"\]/);
});
test('the map layer still gets only stop signs and signals from current()', async () => {
  const body = {elements: [{type: 'node', id: 11, lat: 39.0055, lon: -94.0055, tags: {railway: 'level_crossing'}}]};
  const ri = createRoadInfo({now: () => 0, endpoints: ['a'], fetcher: async () => ({ok: true, json: async () => body})});
  const f = {lat: 39.0055, lon: -94.0055, acc: 5};
  await ri.refresh(f);
  assert.deepEqual(ri.current(f, 'on_route').signs, []);
  assert.equal(ri.signsNear(f.lat, f.lon)[0].type, 'level_crossing');
});
