import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraTarget, createCamera, CAMERA} from '../js/nav/camera.js';

test('zooms out with speed: city close, highway wide', () => {
  assert.equal(cameraTarget({speedMps: 5}).zoom, CAMERA.nearZoom);
  assert.equal(cameraTarget({speedMps: 40}).zoom, CAMERA.farZoom);
  const mid = cameraTarget({speedMps: 20}).zoom;
  assert.ok(mid < CAMERA.nearZoom && mid > CAMERA.farZoom);
});

test('closes in on a turn, fully within 150 m in town and 12 s ahead at speed', () => {
  assert.equal(cameraTarget({speedMps: 10, toManeuverM: 140, stepType: 'turn'}).zoom, CAMERA.turnZoom);
  assert.equal(cameraTarget({speedMps: 30, toManeuverM: 350, stepType: 'off_ramp'}).zoom, CAMERA.turnZoom);
  assert.equal(cameraTarget({speedMps: 30, toManeuverM: 2000, stepType: 'off_ramp'}).zoom, cameraTarget({speedMps: 30}).zoom);
  assert.ok(cameraTarget({speedMps: 10, toManeuverM: 250, stepType: 'turn'}).zoom < CAMERA.turnZoom);
});

test('straight-on steps and arrival do not close in', () => {
  assert.equal(cameraTarget({speedMps: 30, toManeuverM: 50, stepType: 'continue', modifier: 'straight'}).zoom, CAMERA.farZoom + (CAMERA.nearZoom - CAMERA.farZoom) * (2 / 24));
  assert.equal(cameraTarget({speedMps: 30, toManeuverM: 50, stepType: 'continue', modifier: 'slight_left'}).zoom, CAMERA.turnZoom);
});

test('zoom never jumps: at most 0.5 per second', () => {
  const cam = createCamera();
  assert.equal(cam.update({speedMps: 5, t: 0}).zoom, 17);
  assert.equal(cam.update({speedMps: 40, t: 1000}).zoom, 16.5);
  assert.equal(cam.update({speedMps: 40, t: 3000}).zoom, 15.5);
});

test('heading follows the car, held steady when stopped; route bearing before the first move', () => {
  const cam = createCamera();
  assert.equal(cam.update({speedMps: 0, heading: 200, routeBearing: 90, t: 0}).bearing, 90);
  assert.equal(cam.update({speedMps: 10, heading: 45, t: 1000}).bearing, 45);
  assert.equal(cam.update({speedMps: 0.5, heading: 300, t: 2000}).bearing, 45, 'stopped: heading noise ignored');
  assert.equal(cam.update({speedMps: 10, heading: -10, t: 3000}).bearing, 350);
});
