// Claude, Dec 16: navigation engine and GPS reliability pass (branch claude/nav-reliability).
import test from 'node:test';
import assert from 'node:assert/strict';
import {createNavigator} from '../js/nav/progress.js';
import {createGuidance} from '../js/nav/guidance.js';
import {cueText} from '../js/routing.js';
import {createRerouteGate, rerouteStillNeeded, rerouteDecision} from '../js/reroute.js';
import {createRoadInfo, tileKey, tileQuery, MIN_GAP_MS, MAX_PER_MIN, retryAfterMs} from '../js/roadinfo.js';
import {NAV} from '../js/config.js';

const M = 1 / 111195, LM = 1 / (111195 * Math.cos(40 * Math.PI / 180));
const geometry = Array.from({length: 101}, (_, k) => [40 + k * 20 * M, -75]);      // 2 km north
const route = () => ({id: 'r', distanceM: 2000, durationS: 150, geometry,
  steps: [{type: 'depart', atM: 0}, {type: 'turn', modifier: 'right', name: 'Oak St', atM: 1000}, {type: 'turn', modifier: 'left', name: 'Elm St', atM: 1080}, {type: 'arrive', atM: 2000}]});
const fix = (n, e, t, o = {}) => ({lat: 40 + n * M, lon: -75 + e * LM, acc: o.acc ?? 5, speed: o.speed ?? 15, heading: o.heading ?? 0, t});

// ---------- GPS clock skew ----------
test('phone clock 5 s ahead: learned after 3 steady fixes, then navigation works', () => {
  const nav = createNavigator(route(), NAV); let s;
  for (let k = 0; k < 4; k++) s = nav.update(fix(100 + k * 15, 0, k * 1000 + 5000), k * 1000);
  assert.equal(s.gps, 'ok'); assert.equal(s.routeState, 'on_route');
  assert.ok(s.fixAgeMs >= 0 && s.fixAgeMs < 1000, 'age after skew ' + s.fixAgeMs);
});
test('fixes 30 s behind the clock are not learned as skew: a delayed stream stays rejected', () => {
  // A phone clock 30 s behind and a stream delivered 30 s late look identical; only the second is
  // dangerous, so neither is trusted (tradeoff: such a phone shows weak GPS, as before this branch).
  const nav = createNavigator(route(), NAV); let s;
  for (let k = 0; k < 6; k++) s = nav.update(fix(100 + k * 15, 0, k * 1000 - 30000), k * 1000);
  assert.notEqual(s.gps, 'ok');
});
test('a steadily delayed stream cannot confirm arrival', () => {
  const nav = createNavigator(route(), NAV); let s;
  // every fix arrives 12 s late, the last ones right at the destination
  for (let k = 0; k < 8; k++) s = nav.update(fix(1990 + k, 0, 20000 + k * 1000 - 12000, {speed: 1}), 20000 + k * 1000);
  assert.equal(s.arrived, false); assert.notEqual(s.gps, 'ok'); assert.equal(s.fixAccepted, false);
});
test('a burst of replayed old fixes is still rejected (spacing does not match the clock)', () => {
  const nav = createNavigator(route(), NAV);
  nav.update(fix(100, 0, 0), 0);
  let s; for (let k = 0; k < 5; k++) s = nav.update(fix(110 + k, 0, -20000 + k * 1000), 30000 + k * 50);
  assert.notEqual(s.gps, 'ok');
});
test('normal phone (no skew): one stale fix after good ones is rejected', () => {
  const nav = createNavigator(route(), NAV);
  for (let k = 0; k < 3; k++) nav.update(fix(100 + k * 15, 0, k * 1000), k * 1000);
  assert.equal(nav.update(fix(150, 0, -15000), 3000).gps, 'weak');
});

// ---------- off-route ----------
test('5 fixes a second: off-route needs about 2 s, not 3 fixes in 0.4 s', () => {
  const nav = createNavigator(route(), NAV); let s;
  nav.update(fix(300, 0, 0), 0);
  for (let k = 1; k <= 3; k++) s = nav.update(fix(300, 80, 1000 + k * 200), 1000 + k * 200);
  assert.equal(s.reroute, null); assert.equal(s.routeState, 'uncertain');
  for (let k = 4; k <= 12; k++) s = nav.update(fix(300, 80, 1000 + k * 200), 1000 + k * 200);
  assert.deepEqual(s.reroute, {reason: 'off_route'});
});
test('a 35 m-accuracy fix 70 m away is not counted as off route; a 5 m one is', () => {
  for (const [acc, off] of [[35, false], [5, true]]) {
    const nav = createNavigator(route(), NAV); let s;
    nav.update(fix(300, 0, 0), 0);
    for (let k = 1; k <= 4; k++) s = nav.update(fix(300 + k * 10, 70, k * 1000, {acc}), k * 1000);
    assert.equal(!!s.reroute, off, 'acc ' + acc);
  }
});

// ---------- turn timing ----------
test('GPS delay: a 1 s old fix at 25 m/s triggers the "now" cue 25 m earlier', () => {
  const g = createGuidance();
  const st = (to, age) => ({gps: 'ok', routeState: 'on_route', stepIndex: 1, step: {type: 'turn', modifier: 'left', atM: 1000}, nextStep: null, toManeuverM: to, fixAgeMs: age});
  g.update(st(900, 0), {speedMps: 25}); g.update(st(300, 0), {speedMps: 25});
  assert.equal(g.update(st(85, 0), {speedMps: 25}).cue, null);           // now threshold 62.5 m
  const g2 = createGuidance(); g2.update(st(900, 1000), {speedMps: 25}); g2.update(st(300, 1000), {speedMps: 25});
  assert.equal(g2.update(st(85, 1000), {speedMps: 25}).cue?.stage, 'now');
});
test('close maneuvers: "Turn right onto Oak St, then turn left onto Elm St", and no squeezed-in cue', () => {
  const nav = createNavigator(route(), NAV), g = createGuidance(); const said = [];
  for (let d = 0, t = 0; d <= 1078; d += 12, t += 1000) {
    const s = nav.update(fix(d, 0, t, {speed: 12}), t);
    const r = g.update(s, {speedMps: 12});
    if (r.cue) said.push(cueText(r.cue, 'Home'));
  }
  assert.ok(said.some(x => x === 'In 400 feet, Turn right onto Oak St, then turn left onto Elm St' || /^In \d+ feet, Turn right onto Oak St, then turn left onto Elm St$/.test(x)), JSON.stringify(said));
  const after = said.slice(said.findIndex(x => /then turn left/.test(x)) + 1);
  assert.ok(!after.some(x => /^In .*Elm St$/.test(x)), 'no advance/prepare for Elm St after the combined cue: ' + JSON.stringify(after));
  assert.ok(said.includes('Turn left onto Elm St'), 'Elm St still gets its "now" cue: ' + JSON.stringify(said));
});

// ---------- rerouting ----------
test('reroute gate backs off after failures and resets after a success', () => {
  const g = createRerouteGate({cooldownMs: 12000}); let c;
  c = g.begin(0); g.end(c, false);
  assert.equal(g.allow(12000, 'ok'), false); assert.equal(g.allow(24000, 'ok'), true);
  c = g.begin(24000); g.end(c, false);
  assert.equal(g.waitMs, 48000);
  c = g.begin(72000); g.end(c, true);
  assert.equal(g.waitMs, 12000);
  c = g.begin(90000); g.cancel(); g.end(c, false);                       // cancelled: not a failure
  assert.equal(g.waitMs, 12000);
  for (let k = 0; k < 10; k++) { c = g.begin(0); g.end(c, false); }
  assert.equal(g.waitMs, 120000);
});
test('a reroute answer is ignored once the car is back on the route', () => {
  assert.equal(rerouteStillNeeded({routeState: 'on_route'}), false);
  assert.equal(rerouteStillNeeded({routeState: 'off_route'}), true);
  assert.equal(rerouteStillNeeded({routeState: 'uncertain'}), true);
});

// ---------- road data cache ----------
const way = (id, lat0, lat1, limit) => ({type: 'way', id, tags: {maxspeed: limit + ' mph'}, geometry: [{lat: lat0, lon: -75.0055}, {lat: lat1, lon: -75.0055}]});
function fakeOverpass(log, {fail = 0} = {}) {
  return async (url, opts) => {
    log.push({url, q: decodeURIComponent(opts.body.slice(5))});
    if (fail-- > 0) return {ok: false, status: 429, headers: {get: () => null}, json: async () => ({})};
    return {ok: true, json: async () => ({elements: [way(1, 40.000, 40.030, 35)]})};
  };
}
const rfix = (lat, o = {}) => ({lat, lon: -75.0055, acc: 5, speed: 20, heading: 0, ...o});

test('road data: one request covers the car\'s area; passing again within 30 min reuses it', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log)});
  const f = rfix(40.0052);
  await ri.refresh(f);
  assert.equal(log.length, 1); assert.equal(ri.current(f, 'on_route').limit, 35);
  for (let k = 0; k < 20; k++) { now += 1000; await ri.refresh(f); }
  assert.ok(log.length <= 2, 'at most one look-ahead request: ' + log.length);
  now += 20 * 60000; await ri.refresh({...f, speed: 0});
  assert.ok(log.length <= 2); assert.equal(ri.current(f, 'on_route').limit, 35);
});
test('road data: looks ahead along the route (or heading) before the car gets there', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log)});
  await ri.refresh(rfix(40.0052));
  now += MIN_GAP_MS; await ri.refresh(rfix(40.0052), {points: [[40.0252, -75.0055]]});
  assert.equal(log.length, 2);
  assert.match(log[1].q, /\(40\.01950,-75\.01050,40\.03050,/, "look-ahead query is for the 40.02-40.03 tile");
  assert.ok(ri.stats.tiles >= 2);
});
test('road data: failures back off and switch server; Retry-After respected', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log, {fail: 2}), endpoints: ['https://a/', 'https://b/']});
  const f = rfix(40.0052);
  await ri.refresh(f); assert.equal(log.length, 1);
  now += 10000; await ri.refresh(f); assert.equal(log.length, 1, 'waits 30 s after a failure');
  now += 25000; await ri.refresh(f); assert.equal(log.length, 2);
  assert.notEqual(log[0].url, log[1].url, 'second try uses the other server');
  now += 40000; await ri.refresh(f); assert.equal(log.length, 2, 'second failure waits 60 s');
  now += 30000; await ri.refresh(f); assert.equal(log.length, 3); assert.equal(ri.current(f, 'on_route').limit, 35);
});
test('road data: near a tile edge, no limit is shown until both tiles are known', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log)});
  const edge = rfix(40.0099);                                       // 11 m below the 40.01 tile edge
  assert.equal(ri.current(edge, 'on_route').limit, null);
  await ri.refresh(edge);
  assert.equal(log.length, 1, 'both tiles in one request');
  assert.equal(ri.current(edge, 'on_route').limit, 35);
  assert.equal(tileKey(40.0099, -75.0055) !== tileKey(40.0101, -75.0055), true);
  assert.match(tileQuery([tileKey(40.0099, -75.0055), tileKey(40.0101, -75.0055)]), /\(39\.99950,-75\.01050,40\.02050,-74\.99950\)/);
});
test('road data: memory stays bounded (least recently used tiles dropped)', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log), maxTiles: 6});
  for (let k = 0; k < 20; k++) { now += MIN_GAP_MS; await ri.refresh(rfix(40.005 + k * 0.01, {speed: 0})); }
  assert.ok(ri.stats.tiles <= 6, 'tiles ' + ri.stats.tiles);
});

// ---------- review follow-ups (ChatGPT on #4) ----------
test('reroute answer: kept old route when GPS is weak/lost or stale, or the car moved far since the request', () => {
  const off = {routeState: 'off_route', gps: 'ok', fixAgeMs: 500};
  const f = {lat: 40, lon: -75, t: 10000};
  assert.equal(rerouteDecision(off, {from: [40, -75], fix: f, nowMs: 10500}), 'apply');
  assert.equal(rerouteDecision({...off, gps: 'weak'}, {from: [40, -75], fix: f, nowMs: 10500}), 'unreliable');
  assert.equal(rerouteDecision({...off, gps: 'lost'}, {from: [40, -75], fix: f, nowMs: 10500}), 'unreliable');
  assert.equal(rerouteDecision({...off, fixAgeMs: 5000}, {from: [40, -75], fix: f, nowMs: 15000}), 'unreliable');
  assert.equal(rerouteDecision(off, {from: [40, -75], fix: null, nowMs: 10500}), 'unreliable');
  assert.equal(rerouteDecision(off, {from: [39.996, -75], fix: f, nowMs: 10500}), 'moved');       // ~445 m
  assert.equal(rerouteDecision({...off, routeState: 'on_route'}, {fix: f, nowMs: 10500}), 'on_route');
  assert.equal(rerouteStillNeeded({...off, gps: 'weak'}, {fix: f, nowMs: 10500}), false);
});
test('road data: total requests stay bounded through rapid tile crossings and position jumps', async () => {
  let now = 0; const log = [];
  const ri = createRoadInfo({now: () => now, fetcher: fakeOverpass(log), maxTiles: 100});
  // a new tile every second for 3 minutes (jumps of ~1.1 km each)
  for (let k = 0; k < 180; k++) { now += 1000; await ri.refresh(rfix(40.005 + k * 0.01, {speed: 0})); }
  assert.ok(log.length <= 3 * MAX_PER_MIN, 'requests ' + log.length);
  const times = []; now = 0; const log2 = [];
  const r2 = createRoadInfo({now: () => now, fetcher: async (...a) => { times.push(now); return fakeOverpass(log2)(...a); }, maxTiles: 100});
  for (let k = 0; k < 60; k++) { now += 500; await r2.refresh(rfix(40.005 + k * 0.01, {speed: 0})); }
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 4000, 'gap ' + (times[i] - times[i - 1]));
});
test('road data: Retry-After as seconds or HTTP date is respected', async () => {
  assert.equal(retryAfterMs('120', 0), 120000);
  assert.equal(retryAfterMs(new Date(Date.UTC(2026, 0, 1, 0, 3)).toUTCString(), Date.UTC(2026, 0, 1)), 180000);
  assert.equal(retryAfterMs('garbage', 0), 0); assert.equal(retryAfterMs('99999', 0), 15 * 60000);
  let now = Date.UTC(2026, 0, 1); const log = [];
  const ri = createRoadInfo({now: () => now, endpoints: ['a', 'b'], fetcher: async u => { log.push(u); return {ok: false, status: 429, headers: {get: () => new Date(now + 600000).toUTCString()}}; }});
  const f = rfix(40.0052);
  await ri.refresh(f); now += 5 * 60000; await ri.refresh(f);
  assert.equal(log.length, 1, 'still waiting: the date said 10 min');
  now += 5 * 60000 + 1000; await ri.refresh(f); assert.equal(log.length, 2);
});
