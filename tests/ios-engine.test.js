// Claude: Phase 4. The iPhone app runs the bundled engine in JavaScriptCore, which has no fetch, timers,
// AbortController or localStorage. This loads the committed bundle in a bare VM context with only the
// `__native` bridge the Swift app provides, and drives a route through it end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const BUNDLE = 'ios/RoadlogKit/Tests/RoadlogKitTests/Resources/roadlog-engine.js';

test('committed engine bundle matches the source (run node scripts/build-engine.mjs)', () => {
  const before = readFileSync(BUNDLE, 'utf8');
  execFileSync(process.execPath, ['scripts/build-engine.mjs'], {stdio: 'ignore'});
  assert.equal(readFileSync(BUNDLE, 'utf8'), before, 'bundle is stale: rebuild and commit it');
});

function nativeContext(osrm) {
  const timers = new Map(), store = new Map(), fetches = [];
  const ctx = {Math, JSON, Date, Promise, Array, Object, Number, String, Error, TypeError, RangeError, Map, Set, WeakMap, Symbol, Boolean, RegExp, isFinite, parseFloat, parseInt, encodeURIComponent, decodeURIComponent, Intl};
  ctx.globalThis = ctx;
  ctx.__native = {
    setTimeout: (id, ms) => timers.set(id, setTimeout(() => { timers.delete(id); ctx.__fireTimer(id); }, ms)),
    clearTimeout: id => { clearTimeout(timers.get(id)); timers.delete(id); },
    fetch: (id, url) => { fetches.push(url); setImmediate(() => ctx.__fetchDone(id, 200, JSON.stringify(osrm))); },
    cancelFetch: () => {},
    storageGet: k => store.get(k) ?? null,
    storageSet: (k, v) => v == null ? store.delete(k) : store.set(k, v),
    log: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(BUNDLE, 'utf8'), ctx);
  return {ctx, fetches, store, timers};
}

const M = 1 / 111195;
const P = k => [-94, 39 + k * M];
const step = (type, k, extra = {}) => ({maneuver: {type, location: P(k), bearing_after: 0, ...extra}, distance: 0, duration: 0, name: 'Main St', intersections: [{location: P(k)}]});
const raw = {distance: 2000, duration: 160, geometry: {coordinates: Array.from({length: 21}, (_, i) => P(i * 100))},
  legs: [{distance: 2000, duration: 160, steps: [step('depart', 0), step('turn', 1200, {modifier: 'left'}), step('arrive', 2000)]}]};

test('bundle runs with only the native bridge: plan, drive, cues, arrival', async () => {
  const {ctx, fetches, timers} = nativeContext({code: 'Ok', routes: [raw]});
  const E = ctx.RoadlogEngine;
  assert.ok(E && typeof E.planRoutes === 'function');
  const set = await E.planRoutes([39, -94], [39 + 2000 * M, -94], {});
  assert.equal(fetches.length, 1); assert.equal(timers.size, 0, 'request timeout timer cleared');
  assert.equal(set.routes.length, 1); assert.ok(Math.abs(set.routes[0].distanceM - 2000) < 5);
  assert.equal(set.routes[0].steps.map(s => s.type).join(','), 'depart,turn,arrive');
  E.startDrive(0, 'Work');
  let t = Date.now(), out, said = [], arrived = false;
  for (let k = 0; k <= 2000; k += 15) {
    t += 1000; out = E.update({lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t});
    said.push(...out.say);
  }
  for (let i = 0; i < 3 && !arrived; i++) { t += 1000; out = E.update({lat: 39 + 2000 * M, lon: -94, acc: 5, speed: 0, heading: 0, t}); arrived = out.state.arrived; said.push(...out.say); }
  assert.equal(out.state.gps, 'ok');
  assert.equal(arrived, true);
  assert.ok(said.some(s => /left/i.test(s)), 'spoke the left turn: ' + said.join(' | '));
  const sum = E.endDrive();
  assert.ok(sum.distanceM > 1900, 'trip distance ' + sum.distanceM);
});

test('reports persist through the native storage bridge and warn ahead on the drive', async () => {
  const {ctx, store} = nativeContext({code: 'Ok', routes: [raw]});
  const E = ctx.RoadlogEngine;
  assert.equal(E.addReport('crash', 39 + 1500 * M, -94).ok, true);
  assert.ok(store.get('roadlog.reports.v1'));
  await E.planRoutes([39, -94], [39 + 2000 * M, -94], {});
  E.startDrive(0, 'Work');
  let t = Date.now(), alerts = [];
  for (let k = 0; k <= 1000; k += 15) { t += 1000; alerts.push(...E.update({lat: 39 + k * M, lon: -94, acc: 5, speed: 15, heading: 0, t}).alerts); }
  assert.equal(alerts.length, 1); assert.equal(alerts[0].type, 'crash');
});

test('a network failure from the native bridge becomes a normal routing error', async () => {
  const {ctx} = nativeContext({});
  ctx.__native.fetch = (id) => setImmediate(() => ctx.__fetchDone(id, -1, 'offline'));
  await assert.rejects(ctx.RoadlogEngine.planRoutes([39, -94], [39.01, -94], {}), e => !!e.code);
});

test('iPhone engine test drives are current (run node scripts/ios-golden.mjs)', async () => {
  const {record, GOLDEN} = await import('../scripts/ios-golden.mjs');
  const now = await record();
  assert.ok(readFileSync(GOLDEN, 'utf8') === now, 'golden.json is stale: the web engine changed, so rerun node scripts/ios-golden.mjs and make the Swift engine match');
});
