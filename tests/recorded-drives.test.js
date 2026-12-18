// Claude, build-order step 2: every drive recorded on the iPhone (Resources/drives/*.json) is played
// through the web app's engine bundle, which must say exactly what the phone said after every fix.
// ReplayTests.swift plays the same files through the Swift engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync, readdirSync} from 'node:fs';

const DIR = 'ios/RoadlogKit/Tests/RoadlogKitTests/Resources/drives';
const BUNDLE = 'ios/RoadlogKit/Tests/RoadlogKitTests/Resources/roadlog-engine.js';

function engine(responses) {
  const timers = new Map(), store = new Map(), queue = responses.slice();
  const ctx = {Math, JSON, Date, Promise, Array, Object, Number, String, Error, TypeError, RangeError, Map, Set, WeakMap, Symbol, Boolean, RegExp, isFinite, parseFloat, parseInt, encodeURIComponent, decodeURIComponent, Intl};
  ctx.globalThis = ctx;
  ctx.__native = {
    setTimeout: (id, ms) => timers.set(id, setTimeout(() => { timers.delete(id); ctx.__fireTimer(id); }, ms >= 5000 ? ms : Math.min(ms, 5))), // request timeouts stay real; short waits are sped up
    clearTimeout: id => { clearTimeout(timers.get(id)); timers.delete(id); },
    fetch: id => setImmediate(() => {
      const r = queue.shift();
      if (!r) return ctx.__fetchDone(id, -1, 'no recorded response left');
      ctx.__fetchDone(id, r.status > 0 ? r.status : -1, r.status > 0 ? r.body : 'recorded network error');
    }),
    cancelFetch: () => {}, storageGet: k => store.get(k) ?? null, storageSet: (k, v) => v == null ? store.delete(k) : store.set(k, v), log: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(BUNDLE, 'utf8'), ctx);
  return {E: ctx.RoadlogEngine, left: () => queue.length};
}

const files = readdirSync(DIR).filter(f => f.endsWith('.json')).sort();
test('there is at least one recorded drive', () => assert.ok(files.length >= 1));

for (const file of files) {
  test(`recorded drive ${file}: the web engine says what the phone said`, async () => {
    const rec = JSON.parse(readFileSync(`${DIR}/${file}`, 'utf8'));
    assert.equal(rec.version, 1);
    const {E, left} = engine(rec.responses);
    E.SERVICES.mapbox.token = rec.traffic ? 'replay' : '';
    const p = rec.plan;
    await E.planRoutes(p.from, p.to, {stops: p.stops || [], roundTrip: !!p.roundTrip, avoid: p.avoid || []});
    E.startDrive(p.routeIndex || 0, p.destName ?? '');
    let fixes = 0, cues = 0;
    for (const [i, ev] of rec.events.entries()) {
      if (ev.reroute) { try { await E.reroute(ev.reroute.from, ev.reroute.heading ?? undefined); } catch {} continue; }  // a failed reroute failed on the phone too
      const f = ev.fix, fix = {lat: f.lat, lon: f.lon, acc: f.acc, t: f.t, ...(f.speed != null ? {speed: f.speed} : {}), ...(f.heading != null ? {heading: f.heading} : {})};
      const u = E.update(fix);
      assert.deepEqual(JSON.parse(JSON.stringify(u?.say ?? [])), ev.said ?? [], `${file} event ${i}: got ${JSON.stringify(u?.say)} expected ${JSON.stringify(ev.said)}`);
      fixes++; cues += (ev.said || []).length;
    }
    assert.equal(left(), 0, 'every recorded route answer was used');
    assert.ok(fixes > 0);
    assert.ok(cues > 0, 'the drive says something');
  });
}
