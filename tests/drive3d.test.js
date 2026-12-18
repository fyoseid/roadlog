import test from 'node:test';
import assert from 'node:assert/strict';
import {glZoom, lookAhead, lngLat, lineFeature, frame, introFrame} from '../js/drive3d.js';
import {normalizeView, readView, saveView, VIEW_KEY} from '../js/ui.js';
import {createDriveCamera} from '../js/mapview.js';

test('3D view converts Leaflet zoom and [lat, lon] for MapLibre', () => {
  assert.equal(glZoom(17), 16);
  assert.deepEqual(lngLat([39, -94]), [-94, 39]);
  assert.deepEqual(lineFeature([[39, -94], [39.1, -94.2]]).geometry.coordinates, [[-94, 39], [-94.2, 39.1]]);
  assert.deepEqual(lineFeature(null).geometry.coordinates, []);
});

test('3D frame is heading-up, tilted, and keeps the car low on screen', () => {
  const f = frame([39, -94], {zoom: 16, bearing: 90, pitch: 50}, 800);
  assert.deepEqual(f.center, [-94, 39]);
  assert.equal(f.zoom, 15); assert.equal(f.bearing, 90); assert.equal(f.pitch, 50);
  assert.equal(f.padding.top, 304); assert.equal(lookAhead(-5).top, 0);
  const i = introFrame([39, -94], {zoom: 16, bearing: 0, pitch: 45}, 800);
  assert.ok(i.duration >= 1000 && i.essential);
});

test('driving view setting defaults to 2D and saves 3D', () => {
  const m = new Map(), store = {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v)};
  assert.equal(readView(store), '2d');
  assert.equal(saveView('3d', store), '3d'); assert.equal(m.get(VIEW_KEY), '3d'); assert.equal(readView(store), '3d');
  assert.equal(normalizeView('bogus'), '2d');
  assert.equal(readView({getItem() { throw new Error('blocked'); }}), '2d');
});

test('drive camera exposes bearing and tilt for the 3D map', () => {
  const c = createDriveCamera();
  assert.equal(c.view.zoom, c.zoom); assert.ok(c.view.pitch > 0);
  const st = {gps: 'ok', fixAccepted: true, routeState: 'on_route', step: {type: 'continue'}, toManeuverM: 2000};
  c.update(st, {speed: 20, heading: 135}, {}, null, 1000);
  assert.equal(c.view.bearing, 135); assert.equal(c.view.zoom, c.zoom);
});
