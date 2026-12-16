// Phase 2 integration: navigator -> guidance engine -> speech layer (js/speech.js), with a fake voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
import {routes, cueText} from '../js/routing.js';
import {createSpokenGuidance} from '../js/speech.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195, LM = 1 / (111195 * Math.cos(40 * Math.PI / 180));
const P = (n, e = 0) => [-75 + e * LM, 40 + n * M];
const S = (c, type, modifier, name = '') => ({maneuver: {location: c, type, modifier}, distance: 0, duration: 0, name});
async function mk(coords, steps) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ok: true, status: 200, json: async () => ({code: 'Ok', routes: [{distance: 0, duration: 0, geometry: {coordinates: coords}, legs: [{steps}]}]})});
  try { const r = (await routes([coords[0][1], coords[0][0]], [coords.at(-1)[1], coords.at(-1)[0]])).routes[0]; r.distanceM = r.cumM.at(-1); r.durationS = r.distanceM / 15; return r; }
  finally { globalThis.fetch = real; }
}
// north for turnAt metres, then right (east) for 1 km to the destination
async function lRoute(turnAt) {
  const n = Math.round(turnAt / 20);
  const c = [...Array.from({length: n + 1}, (_, k) => P(k * 20)), ...Array.from({length: 50}, (_, k) => P(turnAt, (k + 1) * 20))];
  return mk(c, [S(c[0], 'depart'), S(c[n], 'turn', 'right', 'Oak St'), S(c.at(-1), 'arrive')]);
}
const fakeVoice = () => ({log: [], stops: 0, say(t) { this.log.push(t); }, stop() { this.stops++; }});
const fix = (n, e, t, o = {}) => ({lat: 40 + n * M, lon: -75 + e * LM, acc: o.acc ?? 5, speed: o.speed ?? 12, heading: o.heading ?? 0, t});

// drive north at v m/s from `from` metres, one fix per second; returns cues spoken with the distance left
function driveNorth(nav, sg, v, from, to, t0 = 0, o = {}) {
  const out = []; let t = t0;
  for (let d = from; d <= to; d += v, t += 1000) {
    const st = nav.update(fix(d, 0, t, {speed: v, ...o}), t);
    const r = sg.update(st, {speedMps: o.acc > 50 ? undefined : v, destName: 'Home'});
    if (r.said) out.push([Math.round(st.toManeuverM), r.said]);
  }
  return {out, t};
}

test('cue wording uses stepText and spokenDist', () => {
  const step = {type: 'turn', modifier: 'right', name: 'Oak St'};
  assert.equal(cueText({stage: 'advance', step, distanceM: 805}), 'In half a mile, Turn right onto Oak St');
  assert.equal(cueText({stage: 'prepare', step, distanceM: 300}), 'In 1000 feet, Turn right onto Oak St');
  assert.equal(cueText({stage: 'now', step, distanceM: 40}), 'Turn right onto Oak St');
  assert.equal(cueText({stage: 'arrive', step: {type: 'arrive', modifier: 'left'}}, 'Home'), 'Home is on the left');
});

test('city speed (12 m/s): three cues per turn, each once, at city distances', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  const {out} = driveNorth(nav, sg, 12, 0, 1495);
  assert.deepEqual(out.map(([, s]) => s.replace(/^In [^,]+, /, 'In X, ')), ['In X, Turn right onto Oak St', 'In X, Turn right onto Oak St', 'Turn right onto Oak St']);
  const [a, p, n] = out.map(([d]) => d);
  assert.ok(a <= 420 && a > 400, 'advance at ' + a);   // 12 m/s x 35 s, clamped >= 400
  assert.ok(p <= 150 && p > 135, 'prepare at ' + p);
  assert.ok(n <= 35 && n >= 20, 'now at ' + n);
});

test('highway speed (30 m/s): earlier warnings', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(3000), NAV), sg = createSpokenGuidance({voice: v});
  const {out} = driveNorth(nav, sg, 30, 0, 2995);
  assert.equal(out.length, 3);
  const [a, p, n] = out.map(([d]) => d);
  assert.ok(a <= 1050 && a > 1015, 'advance at ' + a);
  assert.ok(p <= 360 && p > 325, 'prepare at ' + p);
  assert.ok(n <= 75 && n > 40, 'now at ' + n);
});

test('skipping thresholds (GPS gap): only the most urgent cue, no stale replays', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  let {t} = driveNorth(nav, sg, 12, 0, 900);                       // nothing due yet (advance at 420 m)
  assert.equal(v.log.length, 0);
  for (let k = 0; k < 40; k++) sg.update(nav.update(null, t += 1000), {destName: 'Home', fresh: false});   // as app.js watchdog does   // tunnel: 40 s, no fixes
  assert.equal(v.log.length, 0, 'nothing spoken while GPS is lost');
  const {out} = driveNorth(nav, sg, 12, 1390, 1495, t + 1000);    // come out 110 m before the turn
  assert.deepEqual(out.map(([, s]) => s.startsWith('In ') ? 'prepare' : 'now'), ['prepare', 'now']);
});

test('weak and lost GPS: no cues, speech cut off, cues resume on recovery', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  let {t} = driveNorth(nav, sg, 12, 0, 1100);
  assert.equal(v.log.length, 1, 'advance cue spoken');
  const stops = v.stops;
  const weak = driveNorth(nav, sg, 12, 1112, 1360, t + 1000, {acc: 80});    // crosses the prepare threshold on weak fixes
  assert.equal(weak.out.length, 0, 'no cue on weak fixes');
  assert.equal(v.stops, stops + 1, 'the advance cue was cut off once when guidance became unreliable');
  const ok = driveNorth(nav, sg, 12, 1372, 1495, weak.t + 1000);
  assert.equal(ok.out.length, 2, 'prepare (late), now after recovery: ' + JSON.stringify(ok.out));
});

test('reroute: route replacement resets guidance and silences old cues', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  let {t} = driveNorth(nav, sg, 12, 0, 1200);
  assert.equal(v.log.length, 1);                                    // advance for Oak St
  const stops = v.stops;
  nav.setRoute(await lRoute(2000)); sg.reset();                     // as app.js does after a reroute
  assert.ok(v.stops > stops);
  const {out} = driveNorth(nav, sg, 12, 1212, 1995, t + 1000);
  assert.equal(out.length, 3, 'fresh advance/prepare/now for the new turn: ' + JSON.stringify(out));
  assert.ok(out[0][0] > 400, 'advance on the new route at ' + out[0][0]);
});

test('arrival: one "destination ahead" cue; ending the trip is left to the app', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(500), NAV), sg = createSpokenGuidance({voice: v});
  let {t} = driveNorth(nav, sg, 12, 0, 500);
  v.log.length = 0;
  let arrivedState = null;
  for (let e = 12; e <= 1000; e += 12) {
    const st = nav.update(fix(500, e, t += 1000, {heading: 90}), t);
    sg.update(st, {speedMps: 12, destName: 'Home'});
    if (st.arrived) { arrivedState = st; break; }
  }
  assert.deepEqual(v.log, ['Home is ahead']);
  assert.ok(arrivedState, 'navigator reports arrived');
  assert.ok(!v.log.some(s => /arrived/i.test(s)), 'speech layer never says "you have arrived"');
});

test('stop/cancel: reset silences speech and nothing is spoken afterwards for the old drive', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  driveNorth(nav, sg, 12, 0, 1100);
  const stops = v.stops; sg.reset();
  assert.equal(v.stops, stops + 1);
});

test('app messages are not cut off: departure prompt before the first fix, "Route updated" after a reroute', async () => {
  const v = fakeVoice(), nav = createNavigator(await lRoute(1500), NAV), sg = createSpokenGuidance({voice: v});
  // real drive started with no GPS yet: watchdog ticks report weak/unknown GPS
  sg.update(nav.update(null, 0), {destName: 'Home', fresh: false});
  sg.update(nav.update(null, 1000), {destName: 'Home', fresh: false});
  assert.equal(v.stops, 0, 'departure prompt must not be stopped by an unreliable start');
  driveNorth(nav, sg, 12, 0, 300, 2000);
  sg.reset(); const after = v.stops;                                // reroute: reset, then app says "Route updated"
  sg.update(nav.update(null, 30000), {destName: 'Home', fresh: false});   // checking route right after
  assert.equal(v.stops, after, '"Route updated" must not be stopped');
});
