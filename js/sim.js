// Demo drive: a pretend car that follows the route with realistic speeding up and slowing down.
// It runs on its own clock (sim.t). At 4x, one real second moves the clock 4 seconds.
import {pointAt} from './geo.js';

const ACCEL = 2.5, BRAKE = 3.0, TURN_SPEED = 8, MIN_SPEED = 2;

export function createSim(route, onFix, x = 4) {
  const total = route.cum[route.cum.length - 1];
  const turns = route.steps.filter(s => s.type !== 'depart' && s.type !== 'arrive' && s.mod && s.mod !== 'straight').map(s => s.at);
  const cruise = d => { const s = [...route.steps].reverse().find(s => s.at <= d); const v = s && s.dur > 0 ? s.dist / s.dur : 13; return Math.min(35, Math.max(6, v)); };
  const sim = {t: Date.now(), d: 0, v: 0, x, timer: null, realStart: Date.now()};

  // one simulated second
  function step() {
    let target = cruise(sim.d);
    const nextTurn = turns.find(a => a > sim.d);
    if (nextTurn != null) target = Math.min(target, Math.sqrt(TURN_SPEED ** 2 + 2 * BRAKE * Math.max(0, nextTurn - sim.d - 10)));
    target = Math.max(MIN_SPEED, Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, total - sim.d))));
    sim.v = target > sim.v ? Math.min(target, sim.v + ACCEL) : Math.max(target, sim.v - BRAKE);
    sim.d = Math.min(total, sim.d + sim.v);
    sim.t += 1000;
  }
  function tick() {
    for (let i = 0; i < sim.x && sim.d < total; i++) step();
    // A stationary confirmation at the end is a NEW sample, not a duplicate.
    if (sim.d >= total && sim.v === 0) sim.t += 1000;
    const p = pointAt(route, sim.d);
    onFix({lat: p[0], lon: p[1], acc: 5, speed: sim.d >= total ? 0 : sim.v, t: sim.t, sim: true});
    if (sim.d >= total) sim.v = 0;
  }
  sim.start = () => { onFix({...(() => { const p = pointAt(route, 0); return {lat: p[0], lon: p[1]}; })(), acc: 5, speed: 0, t: sim.t, sim: true}); sim.timer = setInterval(tick, 1000); };
  sim.stop = () => { clearInterval(sim.timer); sim.timer = null; };
  sim.setSpeed = v => { sim.x = v; };
  sim.step = tick; // for tests
  return sim;
}
