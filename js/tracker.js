// GPS measurement for one trip. Pure logic: no map, no DOM, no storage.
// Feed it fixes {lat, lon, acc, speed, t}; read numbers from summary().
// The same object drives the live display and the saved trip, so they can't disagree.
import {GPS} from './config.js';
import {hav, bearing} from './geo.js';

const ok = v => v != null && isFinite(v) && v >= 0;

export function createTracker(startT, cfg = GPS) {
  const s = {
    startT, last: null, distance: 0, movingS: 0, maxSpeed: 0, current: 0, heading: null,
    window: [], lastValid: null, path: [], jumps: 0,
    samples: 0, used: 0, rejected: {accuracy: 0, duplicate: 0, jump: 0, speed: 0},
  };

  function push(f) {
    s.samples++;
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lon) || Math.abs(f.lat) > 90 || Math.abs(f.lon) > 180 || !Number.isFinite(f.t)) { s.rejected.accuracy++; return {used: false, why: 'invalid'}; }
    if (!ok(f.acc) || f.acc > cfg.maxAccuracyM) { s.rejected.accuracy++; return {used: false, why: 'accuracy'}; }
    if (!s.last) { s.last = f; s.used++; s.path.push([f.lat, f.lon]); s.current = ok(f.speed) && f.speed <= cfg.maxSpeedMs ? f.speed : 0; return {used: true}; }

    const L = s.last, dt = (f.t - L.t) / 1000;
    if (!(dt >= cfg.minSampleGapS)) { s.rejected.duplicate++; return {used: false, why: 'duplicate'}; }
    const d = hav([L.lat, L.lon], [f.lat, f.lon]);
    const derived = d / dt;
    const noise = (L.acc + f.acc);           // how far apart two fixes can be from error alone

    // teleport: faster than any car could go, even allowing for position error
    if ((d - noise) / dt > cfg.maxSpeedMs) {
      s.rejected.jump++;
      if (++s.jumps >= 3) { s.last = f; s.jumps = 0; } // keep failing? trust the new place, but add no distance
      return {used: false, why: 'jump'};
    }
    s.jumps = 0;

    const reported = ok(f.speed) && f.speed <= cfg.maxSpeedMs ? f.speed : null;
    let speed = reported ?? (dt >= 1 ? (d > noise ? Math.min(derived, cfg.maxSpeedMs) : 0) : s.current);

    // a speed counts toward the record only if it's believable
    let valid = null;
    if (reported != null) {
      if (reported <= cfg.maxSpeedMs && Math.abs(reported - derived) <= cfg.speedAgreeMs + noise / dt) valid = reported;
    } else if (dt >= 1 && derived <= cfg.maxSpeedMs && d > noise) valid = derived;
    if (valid != null && s.lastValid != null && Math.abs(valid - s.lastValid.v) / ((f.t - s.lastValid.t) / 1000) > cfg.maxAccelMs2) valid = null;
    if (valid == null && speed > cfg.movingSpeedMs) s.rejected.speed++;
    // Do not show a position-inconsistent speed spike even if the raw speed
    // alone is within the absolute range. Fall back to measurable movement.
    if (reported != null && valid == null) speed = d > noise ? Math.min(derived,cfg.maxSpeedMs) : 0;
    if (valid != null) s.lastValid = {v: valid, t: f.t};

    // top speed must be held across several fixes in a row
    s.window.push(valid);
    if (s.window.length > cfg.sustainSamples) s.window.shift();
    if (s.window.length === cfg.sustainSamples && s.window.every(v => v != null)) s.maxSpeed = Math.max(s.maxSpeed, Math.min(...s.window));

    // moving time and distance
    const moving = dt <= cfg.maxGapS ? speed >= cfg.movingSpeedMs : derived >= cfg.movingSpeedMs;
    if (moving) s.movingS += dt;
    const real = reported != null ? (speed >= cfg.movingSpeedMs || d > noise) : d > Math.max(3, noise / 2);
    if (real) {
      s.distance += d;
      if (d > 3) s.heading = bearing([L.lat, L.lon], [f.lat, f.lon]);
      s.path.push([f.lat, f.lon]);
    }
    s.current = speed;
    s.last = f; s.used++;
    return {used: true, speed, valid};
  }

  function summary(nowT) {
    const elapsedS = Math.max(0, (nowT - s.startT) / 1000);
    return {
      elapsedS,
      movingS: s.movingS,
      distanceM: s.distance,
      maxSpeedMs: s.maxSpeed,
      avgSpeedMs: elapsedS > 0 ? s.distance / elapsedS : 0,
      movingAvgMs: s.movingS > 0 ? s.distance / s.movingS : 0,
      currentMs: s.current,
      heading: s.heading,
      samples: s.samples, used: s.used, rejected: {...s.rejected},
    };
  }

  return {push, summary, get path() { return s.path; }, get last() { return s.last; }};
}
