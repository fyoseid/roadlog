// Claude: drawing the car on the road (route match, mapped road, or raw GPS).
import test from 'node:test';
import assert from 'node:assert/strict';
import {snapToRoad, createRoadInfo} from '../js/roadinfo.js';
import {markerPosition} from '../js/nav/display.js';

const LM = 1 / (111195 * Math.cos(39 * Math.PI / 180)), M = 1 / 111195;
const road = (id, lon, tags = {}) => ({id, tags, geometry: [[39, lon], [39.01, lon]], bbox: [39, lon, 39.01, lon]});
const fx = (eastM, o = {}) => ({lat: 39.005, lon: -94 + eastM * LM, acc: o.acc ?? 5, heading: o.heading ?? 0, speed: o.speed ?? 10, t: 0});

test('snapToRoad puts a nearby car on the road', () => {
  const s = snapToRoad({roads: [road(1, -94)]}, fx(6));
  assert.equal(s.roadId, 1); assert.ok(Math.abs(s.point[1] + 94) < 1e-7); assert.ok(Math.abs(s.distanceM - 6) < 0.5);
});
test('snapToRoad refuses: too far, poor accuracy, crossing heading, wrong way on a one-way', () => {
  const info = {roads: [road(1, -94)]};
  assert.equal(snapToRoad(info, fx(30)), null);
  assert.equal(snapToRoad(info, fx(6, {acc: 40})), null);
  assert.equal(snapToRoad(info, fx(6, {heading: 90})), null);
  assert.equal(snapToRoad({roads: [road(1, -94, {oneway: 'yes'})]}, fx(6, {heading: 180})), null);
  assert.ok(snapToRoad({roads: [road(1, -94, {oneway: 'yes'})]}, fx(6, {heading: 0})));
});
test('snapToRoad refuses between two parallel roads (would be a guess)', () => {
  const info = {roads: [road(1, -94), road(2, -94 + 14 * LM)]};
  assert.equal(snapToRoad(info, fx(7)), null);
  assert.equal(snapToRoad(info, fx(1)).roadId, 1);             // clearly on road 1
});
test('markerPosition: route when matched, mapped road when off route, raw GPS otherwise', () => {
  const f = fx(6), snap = {point: [39.005, -94]};
  const on = {gps: 'ok', fixAccepted: true, routeState: 'on_route', snapped: [39.005, -94.00001], offsetM: 6};
  assert.deepEqual(markerPosition(on, f, snap), {point: on.snapped, source: 'route'});
  assert.deepEqual(markerPosition({...on, routeState: 'off_route'}, f, snap), {point: snap.point, source: 'road'});
  assert.equal(markerPosition({...on, routeState: 'off_route'}, f, null).source, 'gps');
  assert.equal(markerPosition({...on, gps: 'weak'}, f, snap).source, 'gps');
  assert.equal(markerPosition({...on, offsetM: 45}, f, null).source, 'gps');
  assert.equal(markerPosition(on, null), null);
});
test('roadInfo.snap uses cached tiles only', async () => {
  const body = {elements: [{type: 'way', id: 1, tags: {highway: 'residential'}, geometry: [{lat: 39, lon: -94.0055}, {lat: 39.01, lon: -94.0055}]}]};
  const ri = createRoadInfo({now: () => 0, endpoints: ['a'], fetcher: async () => ({ok: true, json: async () => body})});
  const f = {lat: 39.0055, lon: -94.0055 + 5 * LM, acc: 5, heading: 0, speed: 10};
  assert.equal(ri.snap(f), null);
  await ri.refresh(f);
  assert.equal(ri.snap(f).roadId, 1);
});
