// Claude, Phase 4: records what the web app's engine does on a set of test drives, so the Swift
// rewrite (ios/RoadlogKit) can be checked against it fix by fix. Runs the bundled engine (the exact
// code the web app runs) in a bare VM with a fake router, and writes
// ios/RoadlogKit/Tests/RoadlogKitTests/Resources/golden.json. tests/ios-engine.test.js checks it is current.
import vm from 'node:vm';
import {readFileSync, writeFileSync} from 'node:fs';

const BUNDLE = 'ios/RoadlogKit/Tests/RoadlogKitTests/Resources/roadlog-engine.js';
export const GOLDEN = 'ios/RoadlogKit/Tests/RoadlogKitTests/Resources/golden.json';
const T0 = 1_800_000_000_000;            // fixed clock for fixes, so the file never changes
const M = 1 / 111195;
const LON = M / Math.cos(39 * Math.PI / 180);

// ---- routes the fake router returns ([lon, lat] like Mapbox/OSRM) ----
// L-shaped: 1200 m north, then 800 m west, one point every 100 m.
const pt = d => d <= 1200 ? [-94, 39 + d * M] : [-94 - (d - 1200) * LON, 39 + 1200 * M];
const geom = (len, f) => ({coordinates: Array.from({length: len / 100 + 1}, (_, i) => f(i * 100))});
const man = (type, d, extra = {}) => ({type, location: pt(d), bearing_after: d < 1200 ? 0 : 270, ...extra});
const lanes = [{indications: ['left'], valid: true}, {indications: ['straight'], valid: false}, {indications: ['straight', 'right'], valid: false}];
const routeA = {
  distance: 2000, duration: 170, duration_typical: 150, weight: 1,
  geometry: geom(2000, pt),
  legs: [{distance: 2000, duration: 170, summary: 'Main St, Oak Ave',
    annotation: {congestion: Array.from({length: 20}, (_, i) => i < 5 ? 'low' : i < 9 ? 'heavy' : i === 9 ? 'bogus' : 'moderate'),
      maxspeed: Array.from({length: 20}, (_, i) => i < 12 ? {speed: 45, unit: 'mph'} : i < 16 ? {speed: 50, unit: 'km/h'} : {unknown: true})},
    steps: [
      {maneuver: man('depart', 0), distance: 1200, duration: 90, name: 'Main St', ref: 'KS 7',
        intersections: [{location: pt(0)}, {location: pt(600), traffic_signal: true}, {location: pt(900), stop_sign: true, railway_crossing: true}]},
      {maneuver: man('turn', 1200, {modifier: 'left'}), distance: 800, duration: 80, name: 'Oak Ave', intersections: [{location: pt(1200), lanes}]},
      {maneuver: man('arrive', 2000, {modifier: 'right'}), distance: 0, duration: 0, name: 'Oak Ave', intersections: [{location: pt(2000)}]},
    ]}],
};
// A slower but shorter alternative: straight north 1700 m.
const routeA2 = {distance: 1700, duration: 200, geometry: geom(1700, d => [-94, 39 + d * M]),
  legs: [{distance: 1700, duration: 200, summary: 'Main St', steps: [
    {maneuver: {type: 'depart', location: [-94, 39], bearing_after: 0}, distance: 1700, duration: 200, name: 'Main St', intersections: []},
    {maneuver: {type: 'arrive', location: [-94, 39 + 1700 * M]}, distance: 0, duration: 0, name: 'Main St', intersections: []}]}]};
// Two legs: stop at 1000 m (on Main St), then on to the end.
const routeB = {distance: 2000, duration: 180, geometry: geom(2000, pt),
  legs: [
    {distance: 1000, duration: 80, summary: 'Main St', steps: [
      {maneuver: man('depart', 0), distance: 1000, duration: 80, name: 'Main St', intersections: []},
      {maneuver: man('arrive', 1000, {modifier: 'left'}), distance: 0, duration: 0, name: 'Main St', intersections: []}]},
    {distance: 1000, duration: 100, summary: 'Oak Ave', steps: [
      {maneuver: man('depart', 1000), distance: 200, duration: 20, name: 'Main St', intersections: []},
      {maneuver: man('end of road', 1200, {modifier: 'sharp left'}), distance: 800, duration: 80, name: 'Oak Ave', intersections: []},
      {maneuver: man('arrive', 2000), distance: 0, duration: 0, name: '', intersections: []}]}]};

// ---- drives ----
// A fix at distance d along routeA, pushed sideways by `side` metres (east = +).
const at = (d, t, o = {}) => {
  const p = pt(d), side = o.side || 0;
  return {lat: p[1] + (o.north || 0) * M, lon: p[0] + side * LON, acc: o.acc ?? 5, t,
    ...(o.speed === undefined ? {speed: 15} : o.speed === null ? {} : {speed: o.speed}),
    ...(o.heading === null ? {} : {heading: o.heading ?? (d < 1200 ? 0 : 270)})};
};
function drive({from = 0, to = 2000, step = 15, speed = 15, dt = 1000, t = T0, jitter = 0, heading} = {}) {
  const out = [];
  for (let d = from, i = 0; d <= to; d += step, i++) { t += dt; out.push({fix: at(Math.min(d, to), t, {speed, side: jitter * Math.sin(i * 1.7), heading})}); }
  return out;
}
const lastT = ev => ev.filter(e => e.fix).at(-1).fix.t;
const park = (ev, d, n = 3) => { let t = lastT(ev); for (let i = 0; i < n; i++) ev.push({fix: at(d, t += 1000, {speed: 0})}); return ev; };

// Places around routeA/routeB for search along the route: on the way, off to the side, behind the car,
// past the turn, a duplicate name, and one too far from the road.
const place = (name, d, east = 0, north = 0) => ({name, lat: pt(d)[1] + north * M, lon: pt(d)[0] + east * LON, id: name});
const ALONG_CASE = {fromM: 300, places: [
  place('Gas A', 800, 120), place('Gas A', 820, 100), place('Behind', 100, 50), place('Far', 900, 900),
  place('Corner', 1200, 0, 150), place('Oak St Cafe', 1600, 0, -200), place('Near car', 300, -40)].map((p, i) => ({...p, alongM: [800, 820, 100, 900, 1200, 1600, 300][i]}))};
const LEAVE_CASES = [
  {arriveBy: T0, routeS: 1200},
  {arriveBy: T0, routeS: 1210, forecast: true},
  {arriveBy: T0, routeS: 300},
  {arriveBy: T0 + 30000, routeS: 1200, personal: {n: 6, medianS: 1500, lowS: 1380, highS: 1740, confidence: 'medium', scope: 'same_time'}},
  {arriveBy: T0, routeS: 1200, forecast: true, personal: {n: 12, medianS: 900, lowS: 850, highS: 950, confidence: 'high', scope: 'all'}},
  {arriveBy: T0, routeS: 999.6, personal: {n: 3, medianS: 1100, lowS: 1000, highS: 1300, confidence: 'low', scope: 'all'}},
  {departAt: T0, routeS: 1200, personal: {n: 6, medianS: 1500, lowS: 1380, highS: 1740, confidence: 'medium', scope: 'same_time'}},
  {departAt: T0 + 1, routeS: 640.4, forecast: true},
];

function scenarios() {
  const list = [];
  const A = {code: 'Ok', routes: [routeA, routeA2]};
  const plan = {from: [39, -94], to: [39 + 1200 * M, -94 - 800 * LON]};
  list.push({name: 'normal drive with turn, lanes, signs and arrival', response: A, plan, events: park(drive({jitter: 6}), 2000), along: ALONG_CASE});
  list.push({name: 'second route chosen, slow fixes, car leaves it', response: A, plan, routeIndex: 1,
    events: park(drive({to: 1700, step: 40, dt: 3000, speed: 13}).map(e => ({fix: {...e.fix, lon: -94}})), 1700)});
  list.push({name: 'speeding on Main St', response: A, plan, events: drive({to: 1100, step: 25, speed: 25})});
  {
    const ev = drive({to: 400});
    let t = lastT(ev);
    ev.push({fix: at(430, t += 1000)}, {fix: at(445, t)});                 // duplicate time
    ev.push({fix: at(460, t - 20000)});                                    // stale
    ev.push({fix: at(475, t += 1000, {acc: 80})});                         // weak accuracy
    ev.push({fix: at(1400, t += 1000)});                                   // teleport ahead
    t += 15000;                                                            // 15 s gap
    for (let d = 500; d <= 900; d += 15) ev.push({fix: at(d, t += 1000, {speed: null, heading: null})});
    ev.push({fix: {lat: NaN, lon: -94, acc: 5, t: t += 1000}});            // garbage
    list.push({name: 'GPS trouble: duplicates, stale, weak, jump, gap, no speed', response: A, plan, events: ev});
  }
  {
    const ev = drive({to: 300});
    let t = lastT(ev);
    for (let i = 1; i <= 6; i++) ev.push({fix: at(300 + i * 10, t += 1000, {side: 20 * i, heading: 90})});
    ev.push({reroute: {from: [39 + 300 * M, -94 + 120 * LON], heading: 270}});
    for (let d = 0; d <= 600; d += 15) ev.push({fix: at(d, t += 1000)});
    list.push({name: 'off route, reroute, continue', response: A, plan, events: ev});
  }
  {
    const ev = drive({to: 300});
    let t = lastT(ev);
    for (let d = 300; d >= 200; d -= 12) ev.push({fix: at(d, t += 1000, {heading: 180})});
    list.push({name: 'wrong way', response: A, plan, events: ev});
  }
  list.push({name: 'report ahead warns once', response: A, plan, reports: [{type: 'crash', lat: 39 + 1150 * M, lon: -94}, {type: 'police', lat: 39 + 700 * M, lon: -94 + 200 * LON}],
    events: drive({to: 1300})});
  {
    const B = {code: 'Ok', routes: [routeB]};
    const ev = park(drive({jitter: 3}), 2000);
    const i = ev.findIndex(e => e.fix.t > T0 + 75000);
    ev.splice(i, 0, {reroute: {from: [39 + 1100 * M, -94], heading: 0}});
    list.push({name: 'stop on the way, reroute keeps remaining stops', response: B, plan: {...plan, stops: [[39 + 1000 * M, -94]]}, events: ev, destName: '', along: ALONG_CASE});
  }
  list.push({name: 'round trip', response: {code: 'Ok', routes: [routeB]}, plan: {...plan, roundTrip: true}, destName: 'your start', events: park(drive({step: 30}), 2000)});
  list.push({name: 'no route', response: {code: 'NoRoute', message: 'Impossible route'}, plan, events: []});
  list.push({name: 'server error', response: {message: 'busy'}, status: 503, plan, events: []});
  return list;
}

function engine(sc) {
  const timers = new Map(), store = new Map();
  const ctx = {Math, JSON, Date, Promise, Array, Object, Number, String, Error, TypeError, RangeError, Map, Set, WeakMap, Symbol, Boolean, RegExp, isFinite, parseFloat, parseInt, encodeURIComponent, decodeURIComponent, Intl};
  ctx.globalThis = ctx;
  ctx.__native = {
    setTimeout: (id, ms) => timers.set(id, setTimeout(() => { timers.delete(id); ctx.__fireTimer(id); }, ms >= 5000 ? ms : Math.min(ms, 5))), // request timeouts stay real; short waits are sped up
    clearTimeout: id => { clearTimeout(timers.get(id)); timers.delete(id); },
    fetch: (id) => setImmediate(() => ctx.__fetchDone(id, sc.status ?? 200, JSON.stringify(sc.response))),
    cancelFetch: () => {}, storageGet: k => store.get(k) ?? null, storageSet: (k, v) => v == null ? store.delete(k) : store.set(k, v), log: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(BUNDLE, 'utf8'), ctx);
  return ctx.RoadlogEngine;
}
const plain = x => JSON.parse(JSON.stringify(x, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? null : v));
const strip = u => { if (u?.summary) { delete u.summary.elapsedS; delete u.summary.avgSpeedMs; } return u; };

export async function record() {
  const out = [];
  for (const sc of scenarios()) {
    const E = engine(sc);
    for (const r of sc.reports || []) E.addReport(r.type, r.lat, r.lon);
    const exp = {};
    try {
      exp.plan = plain(await E.planRoutes(sc.plan.from, sc.plan.to, {stops: sc.plan.stops || [], roundTrip: !!sc.plan.roundTrip}));
    } catch (e) { exp.error = e.code || 'error'; out.push({...sc, expected: exp}); continue; }
    if (sc.along) exp.along = plain({
      corridor: E.corridorAhead(0, sc.along.fromM, {aheadM: 1500, sampleM: 200}),
      places: E.placesAlongRoute(0, sc.along.places, sc.along.fromM, {bufferM: 300}),
      stops: sc.along.places.map(p => E.stopsWithPlace(0, sc.along.fromM, {...p, alongM: p.alongM}))});
    exp.start = plain(E.startDrive(sc.routeIndex || 0, sc.destName ?? 'Work'));
    exp.outputs = [];
    for (const ev of sc.events) {
      if (ev.fix) { const u = strip(plain(E.update(ev.fix))); if (u) u.car = plain(E.carAt(ev.fix.t + 500)); exp.outputs.push(u); }
      else exp.outputs.push({reroute: plain(await E.reroute(ev.reroute.from, ev.reroute.heading))});
    }
    exp.end = strip({summary: plain(E.endDrive())}).summary;
    out.push({...sc, expected: exp});
  }
  // leave-by planner cases, run through the same bundle
  const E = engine({response: {code: 'Ok', routes: []}});
  const leave = LEAVE_CASES.map(c => ({input: c, expected: plain(c.departAt != null ? E.planArrive(c) : E.planLeave(c))}));
  // NaN coordinates can't go in JSON: mark them so the Swift side can rebuild the garbage fix.
  return JSON.stringify({generatedBy: 'scripts/ios-golden.mjs', scenarios: out, leave}, (k, v) => typeof v === 'number' && Number.isNaN(v) ? 'NaN' : v) + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(GOLDEN, await record());
  console.log('wrote ' + GOLDEN);
}
