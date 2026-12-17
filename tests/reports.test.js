// Claude: Phase 3D local hazard/police reports.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createReports, reportsAhead, REPORT_TYPES, DEDUPE_M, RATE_MS, ageText} from '../js/reports.js';

const mem = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v)}; };
const M = 1 / 111195;
function clock(t0 = 1_700_000_000_000) { let t = t0; const f = () => t; f.add = ms => { t += ms; }; return f; }

test('add, persist, reload', () => {
  const s = mem(), now = clock(), r = createReports({storage: s, now});
  const a = r.add({type: 'police', lat: 38.9, lon: -94.8});
  assert.equal(a.ok, true); assert.equal(a.merged, false);
  assert.equal(createReports({storage: s, now}).active().length, 1);
});
test('refuses bad type, missing location, and taps too close together', () => {
  const now = clock(), r = createReports({storage: mem(), now});
  assert.equal(r.add({type: 'speedtrap', lat: 1, lon: 1}).code, 'bad_type');
  assert.equal(r.add({type: 'crash', lat: NaN, lon: 1}).code, 'no_location');
  assert.equal(r.add({type: 'crash', lat: 0, lon: 0}).code, 'no_location');
  assert.equal(r.add({type: 'crash', lat: 38.9, lon: -94.8}).ok, true);
  assert.equal(r.add({type: 'hazard', lat: 38.95, lon: -94.8}).code, 'too_soon');
  now.add(RATE_MS); assert.equal(r.add({type: 'hazard', lat: 38.95, lon: -94.8}).ok, true);
});
test('same type nearby is a confirmation, not a duplicate; other types stay separate', () => {
  const now = clock(), r = createReports({storage: mem(), now});
  r.add({type: 'crash', lat: 38.9, lon: -94.8}); now.add(RATE_MS);
  const b = r.add({type: 'crash', lat: 38.9 + (DEDUPE_M - 20) * M, lon: -94.8});
  assert.equal(b.merged, true); assert.equal(r.active().length, 1); assert.equal(r.active()[0].confirms, 1);
  now.add(RATE_MS); r.add({type: 'police', lat: 38.9, lon: -94.8});
  assert.equal(r.active().length, 2);
});
test('every report expires by type; Still there extends it', () => {
  const now = clock(), r = createReports({storage: mem(), now});
  const {report} = r.add({type: 'congestion', lat: 38.9, lon: -94.8});
  now.add(25 * 60000); r.stillThere(report.id);
  now.add(25 * 60000); assert.equal(r.active().length, 1, 'extended');
  now.add(REPORT_TYPES.congestion.ttlMin * 60000); assert.equal(r.active().length, 0, 'expired');
});
test('Not there removes your own report at once, others after two votes', () => {
  const s = mem(), now = clock(), r = createReports({storage: s, now});
  const mine = r.add({type: 'hazard', lat: 38.9, lon: -94.8}).report;
  assert.equal(r.notThere(mine.id).removed, true);
  // simulate a report from someone else (future shared backend)
  s.setItem('roadlog.reports.v1', JSON.stringify([{id: 'x', type: 'hazard', lat: 38.9, lon: -94.8, createdAt: now(), confirmedAt: now(), expiresAt: now() + 3600e3, confirms: 0, notThere: 0, mine: false}]));
  const r2 = createReports({storage: s, now});
  assert.equal(r2.notThere('x').removed, false); assert.equal(r2.notThere('x').removed, true);
});
test('reportsAhead: only on the route, ahead of the car, nearest first; route untouched', () => {
  const coords = Array.from({length: 21}, (_, i) => [39 + i * 100 * M, -94]), cum = coords.map((_, i) => i * 100);
  const route = {coords, cum};
  const reps = [
    {id: 'behind', lat: 39 + 200 * M, lon: -94},
    {id: 'ahead2', lat: 39 + 1200 * M, lon: -94},
    {id: 'ahead1', lat: 39 + 700 * M, lon: -94 + 20 * M / Math.cos(39 * Math.PI / 180)},
    {id: 'offroute', lat: 39 + 900 * M, lon: -94 + 300 * M},
    {id: 'far', lat: 39 + 1990 * M, lon: -94},
  ];
  const got = reportsAhead(route, 500, reps, {maxM: 1000});
  assert.deepEqual(got.map(x => x.report.id), ['ahead1', 'ahead2']);
  assert.ok(Math.abs(got[0].aheadM - 200) < 2);
  assert.equal(route.lastI, undefined);
});
test('ageText', () => {
  assert.equal(ageText({confirmedAt: 0}, 20000), 'just now');
  assert.equal(ageText({confirmedAt: 0}, 5 * 60000), '5 min ago');
  assert.equal(ageText({confirmedAt: 0}, 125 * 60000), '2 h ago');
});
