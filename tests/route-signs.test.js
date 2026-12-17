// Traffic lights, stop signs and speed limits from the route itself (Mapbox), shown even when road data is down.
import test from 'node:test';
import assert from 'node:assert/strict';
import {route as providerRoute, routeLimitAt} from '../js/nav/provider.js';
import {roadSignView, roadSignPanel} from '../js/road-sign-ui.js';
import {SERVICES} from '../js/config.js';

const M = 1 / 111195, P = k => [-94, 39 + k * M];
const raw = {distance: 2000, duration: 200, duration_typical: 180, geometry: {coordinates: [P(0), P(500), P(1000), P(1500), P(2000)]},
  legs: [{annotation: {congestion: ['low', 'low', 'low', 'low'], maxspeed: [{speed: 35, unit: 'mph'}, {speed: 35, unit: 'mph'}, {unknown: true}, {speed: 72, unit: 'km/h'}]},
    steps: [
      {maneuver: {type: 'depart', location: P(0)}, intersections: [{location: P(0)}, {location: P(500), traffic_signal: true}]},
      {maneuver: {type: 'turn', modifier: 'left', location: P(1000)}, intersections: [{location: P(1000), stop_sign: true}, {location: P(1500), yield_sign: true, railway_crossing: true}, {location: [-93.9, 39], traffic_signal: true}]},
      {maneuver: {type: 'arrive', location: P(2000)}}]}]};
const ok = body => ({ok: true, status: 200, json: async () => body});
async function mapboxRoute() {
  const t = SERVICES.mapbox.token, f = globalThis.fetch; SERVICES.mapbox.token = 'pk.test'; const calls = [];
  globalThis.fetch = async u => { calls.push(String(u)); return ok({code: 'Ok', routes: [raw]}); };
  try { return {set: await providerRoute({origin: [39, -94], destination: [39 + 2000 * M, -94]}), calls}; } finally { globalThis.fetch = f; SERVICES.mapbox.token = t; }
}

test('Mapbox route carries its lights, signs and crossings in order, placed along the route', async () => {
  const {set, calls} = await mapboxRoute();
  assert.match(calls[0], /annotations=congestion,duration,maxspeed/);
  const r = set.routes[0];
  assert.deepEqual(r.routeSigns.map(s => [s.type, Math.round(s.atM)]), [['traffic_signals', 500], ['stop', 1000], ['give_way', 1500], ['level_crossing', 1500]]);
  assert.ok(r.routeSigns.every(s => s.direction === 'matches' && s.source === 'route'));   // the far-off one is dropped
});
test('posted limits along the route, in mph, unknown stays unknown', async () => {
  const r = (await mapboxRoute()).set.routes[0];
  assert.equal(routeLimitAt(r, 100), 35); assert.equal(routeLimitAt(r, 1200), null); assert.equal(routeLimitAt(r, 1700), 45);
});
test('sign panel and map use route signs when road data is down; limit falls back to the route', async () => {
  const r = (await mapboxRoute()).set.routes[0];
  const road = {current: () => ({limit: null, signs: []}), signsNear: () => [], status: () => ({state: 'retrying', ageMs: null})};
  const v = roadSignView({road, tracker: {ahead: () => []}, fix: {lat: 39 + 300 * M, lon: -94, acc: 5}, state: {gps: 'ok', routeState: 'on_route', alongM: 300}, route: r});
  assert.deepEqual(v.upcoming.map(s => [s.type, s.distM]), [['traffic_signals', 200]]);
  assert.equal(v.mapSigns.length, 4); assert.equal(v.limit, 35); assert.equal(v.status.state, 'route');
  const html = roadSignPanel(v);
  assert.match(html, /Traffic light/); assert.doesNotMatch(html, /unavailable/);
});
test('road-data signs win where both report the same spot; OSRM routes change nothing', () => {
  const road = {current: () => ({limit: 30, signs: []}), signsNear: () => [{id: 'n1', type: 'stop', lat: 39 + 1003 * M, lon: -94}], status: () => ({state: 'ok', ageMs: 0})};
  const route = {routeSigns: [{id: 'route:stop', type: 'stop', lat: 39 + 1000 * M, lon: -94, atM: 1000, direction: 'matches', source: 'route'}]};
  const v = roadSignView({road, tracker: {ahead: () => []}, fix: {lat: 39 + 800 * M, lon: -94, acc: 5}, state: {gps: 'ok', routeState: 'on_route', alongM: 800}, route});
  assert.equal(v.mapSigns.length, 1); assert.equal(v.mapSigns[0].id, 'n1'); assert.equal(v.limit, 30);
  const plain = roadSignView({road, tracker: {ahead: () => []}, fix: {lat: 39 + 800 * M, lon: -94, acc: 5}, state: {gps: 'ok', routeState: 'on_route', alongM: 800}, route: {}});
  assert.equal(plain.mapSigns.length, 1); assert.equal(plain.status.state, 'ok');
});
test('demo drives show the route\'s own signs and limit, without road-data lookups', async () => {
  const r = (await mapboxRoute()).set.routes[0];
  const road = {current: () => { throw Error('no road lookups in demo'); }, signsNear: () => { throw Error('no'); }};
  const v = roadSignView({road, tracker: null, fix: {lat: 39 + 300 * M, lon: -94, acc: 5}, state: {gps: 'ok', routeState: 'on_route', alongM: 300}, demo: true, route: r});
  assert.deepEqual(v.upcoming.map(s => [s.type, s.distM]), [['traffic_signals', 200]]);
  assert.equal(v.mapSigns.length, 4); assert.equal(v.limit, 35);
  assert.equal(roadSignView({road, fix: {lat: 39, lon: -94}, state: {alongM: 0}, demo: true, route: {}}).status.state, 'demo');   // OSRM route: as before
});
