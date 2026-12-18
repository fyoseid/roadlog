import test from 'node:test';
import assert from 'node:assert/strict';
import {RUN_DISTANCES, trackQuery, tracksFromOsm, trackAt, nearestTrack, createRunTimer, addRun, distM} from '../js/social/track.js';
import {presenceRecord, freshOthers, createPresence, loadPresenceSettings, savePresenceSettings, demoTesters, demoPosition, ageText} from '../js/social/presence.js';

// A straight 1.2 km north-south drag strip mapped as a raceway line.
const strip = {elements: [{type: 'way', id: 7, tags: {highway: 'raceway', name: 'Test Dragway', sport: 'drag_racing'},
  geometry: [{lat: 39.0, lon: -95.0}, {lat: 39.0108, lon: -95.0}]}]};
const tracks = tracksFromOsm(strip);
const north = m => [39.0 + m / 111195, -95.0];

test('tracks come from OpenStreetMap raceways and only count on them', () => {
  assert.equal(tracks.length, 1); assert.equal(tracks[0].kind, 'drag'); assert.equal(tracks[0].name, 'Test Dragway');
  assert.match(trackQuery([39, -95]), /highway"="raceway/);
  assert.equal(trackAt(north(300), tracks)?.id, 'way/7');
  assert.equal(trackAt([39.003, -95.0004], tracks)?.id, 'way/7');   // ~35 m to the side: still on it
  assert.equal(trackAt([39.003, -95.002], tracks), null);            // ~170 m away: public road
  const n = nearestTrack([39.003, -95.02], tracks); assert.ok(n.distanceM > 1500 && n.distanceM < 1800);
  const closedTrack = tracksFromOsm({elements: [{type: 'way', id: 9, tags: {leisure: 'track', sport: 'motor'},
    geometry: [{lat: 0, lon: 0}, {lat: 0, lon: .01}, {lat: .01, lon: .01}, {lat: .01, lon: 0}, {lat: 0, lon: 0}]}]});
  assert.ok(closedTrack[0].area); assert.ok(trackAt([.005, .005], closedTrack));
});

// Constant 8 m/s^2 launch from a stop, fixes every 0.5 s.
function launch(timer, {dist = 402.336, a = 8, off = null} = {}) {
  let t = 1_000_000;
  timer.update({lat: north(0)[0], lon: north(0)[1], acc: 5, speed: 0, t}); t += 500;
  timer.update({lat: north(0)[0], lon: north(0)[1], acc: 5, speed: 0, t});
  for (let s = 0.5; s < 30 && !['finished', 'aborted'].includes(timer.state.phase); s += 0.5) {
    const d = 0.5 * a * s * s, p = off && d > off ? [north(d)[0], -95.003] : north(d);
    timer.update({lat: p[0], lon: p[1], acc: 5, speed: a * s, t: t + s * 1000});
  }
  return timer.state;
}

test('a quarter-mile run is timed from the stop with splits and trap speed', () => {
  const s = launch(createRunTimer({distanceM: RUN_DISTANCES[0].m, tracks}));
  assert.equal(s.phase, 'finished');
  const ideal = Math.sqrt(2 * 402.336 / 8);              // 10.03 s
  assert.ok(Math.abs(s.elapsedS - ideal) < 0.35, `elapsed ${s.elapsedS} vs ${ideal}`);
  assert.deepEqual(s.splits.map(x => x.id), ['60ft', '330ft', 'eighth', '1000ft']);
  assert.ok(s.splits.every((x, i, a) => i === 0 || x.s > a[i - 1].s));
  assert.ok(Math.abs(s.trapMph - 8 * ideal * 2.23694) < 6, `trap ${s.trapMph}`);
});

test('a run must start from a stop, and leaving the track or weak GPS ends it', () => {
  const rolling = createRunTimer({distanceM: 402.336, tracks});
  rolling.update({lat: north(0)[0], lon: north(0)[1], acc: 5, speed: 20, t: 0});
  assert.equal(rolling.state.phase, 'armed'); assert.match(rolling.state.note, /stop/i);
  const left = launch(createRunTimer({distanceM: 402.336, tracks}), {off: 150});
  assert.equal(left.phase, 'aborted'); assert.match(left.note, /Left the track/);
  const road = createRunTimer({distanceM: 402.336, tracks});
  road.update({lat: 39.003, lon: -95.01, acc: 5, speed: 0, t: 0});
  assert.equal(road.state.phase, 'armed'); assert.match(road.state.note, /only works on a race track/);
  const weak = createRunTimer({distanceM: 402.336, tracks});
  weak.update({lat: north(0)[0], lon: north(0)[1], acc: 5, speed: 0, t: 0});
  weak.update({lat: north(0)[0], lon: north(0)[1], acc: 5, speed: 0, t: 500});
  weak.update({lat: north(4)[0], lon: north(4)[1], acc: 5, speed: 4, t: 1000});
  weak.update({lat: north(20)[0], lon: north(20)[1], acc: 60, speed: 8, t: 1500});
  assert.equal(weak.state.phase, 'aborted');
});

test('leaderboard keeps best times first per distance', () => {
  let b = addRun({}, {distanceId: 'quarter', elapsedS: 12.1});
  b = addRun(b, {distanceId: 'quarter', elapsedS: 11.4});
  b = addRun(b, {distanceId: 'mile', elapsedS: 40});
  assert.deepEqual(b.quarter.map(r => r.elapsedS), [11.4, 12.1]); assert.equal(b.mile.length, 1);
});

test('testers map shares only when on, throttled, and drops stale or departed testers', () => {
  const sent = [], subs = [];
  const backend = {publish: r => sent.push(r), leave: id => sent.push({id, gone: true}), subscribe: fn => { subs.push(fn); return () => {}; }};
  let t = 0;
  const pr = createPresence({backend, me: {id: 'me', name: 'Fyo', share: false}, now: () => t});
  assert.equal(pr.fix({lat: 39, lon: -94, speed: 10}), false);          // off by default
  pr.set({share: true});
  assert.equal(pr.fix({lat: 39.123456, lon: -94.654321, speed: 10.04}), true);
  assert.deepEqual([sent[0].lat, sent[0].lon, sent[0].speedMs], [39.12346, -94.65432, 10]);
  t = 2000; assert.equal(pr.fix({lat: 39, lon: -94}), false);          // throttled
  t = 6000; assert.equal(pr.fix({lat: 39, lon: -94}), true);
  subs[0]({id: 'a', name: 'A', lat: 39, lon: -94, at: 5000});
  subs[0]({id: 'me', name: 'echo', lat: 39, lon: -94, at: 5000});
  assert.deepEqual(pr.others().map(r => r.id), ['a']);
  t = 200000; assert.deepEqual(pr.others(), []);                       // stale
  subs[0]({id: 'b', lat: 1, lon: 1, at: t}); subs[0]({id: 'b', gone: true, at: t});
  assert.deepEqual(pr.others(), []);
  pr.set({share: false}); assert.deepEqual(sent.at(-1), {id: 'me', gone: true});
  assert.equal(presenceRecord({id: 'x', name: 'x'}, {lat: NaN, lon: 1}, 0), null);
  assert.deepEqual(freshOthers({}, 'me', 0), []);
  assert.equal(ageText(5000), 'now'); assert.equal(ageText(90000), '2 min ago');
});

test('presence settings persist and demo testers move', () => {
  const m = new Map(), st = {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v)};
  const s = loadPresenceSettings(st); assert.equal(s.share, false); assert.ok(s.id);
  savePresenceSettings({...s, name: 'Fyodor', share: true}, st);
  const again = loadPresenceSettings(st); assert.equal(again.id, s.id); assert.equal(again.name, 'Fyodor'); assert.equal(again.share, true);
  const [d] = demoTesters([39, -94.8], 1);
  const a = demoPosition(d, 0), b = demoPosition(d, 10);
  assert.ok(distM([a.lat, a.lon], [b.lat, b.lon]) > 20); assert.match(a.name, /^Demo /);
});
