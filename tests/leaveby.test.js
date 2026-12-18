import test from 'node:test';
import assert from 'node:assert/strict';
import {LEAVE, estimateDrive, planLeave, planArrive, leaveBy} from '../js/nav/leaveby.js';

const T = Date.UTC(2027, 0, 4, 15, 0);   // arrive-by time, a whole minute
const personal = (o = {}) => ({n: 6, medianS: 1500, lowS: 1380, highS: 1740, confidence: 'medium', scope: 'same_time', ...o});

test('route time alone: a range with slack, labelled as the route estimate', () => {
  const e = estimateDrive({routeS: 1200});
  assert.deepEqual([e.driveS, e.lowS, e.highS, e.basis, e.estimate], [1200, 1200, 1440, 'route', true]);
  assert.equal(estimateDrive({routeS: 1200, forecast: true}).highS, 1320);
  assert.equal(estimateDrive({routeS: 300}).highS, 300 + LEAVE.minMarginS, 'short trips still get 2 minutes');
  assert.equal(estimateDrive({routeS: 1200, forecast: true}).basis, 'traffic_forecast');
  assert.throws(() => estimateDrive({routeS: 0}), {code: 'bad_input'});
});

test('your own trips pull the estimate toward how long you really take, and say so', () => {
  const e = estimateDrive({routeS: 1200, personal: personal()});
  assert.deepEqual([e.driveS, e.lowS, e.highS, e.basis], [1350, 1290, 1590, 'both']);
  assert.deepEqual(e.sources.map(s => s.kind), ['route', 'your_trips']);
  assert.equal(e.sources[1].n, 6);
  const hi = estimateDrive({routeS: 1200, personal: personal({confidence: 'high'})});
  assert.equal(hi.driveS, Math.round(0.67 * 1500 + 0.33 * 1200));
  const fast = estimateDrive({routeS: 1200, personal: personal({medianS: 900, lowS: 850, highS: 950})});
  assert.ok(fast.lowS <= fast.driveS && fast.driveS <= fast.highS);
});

test('arrive by: safe leave time and latest leave time, whole minutes', () => {
  const p = planLeave({arriveBy: T, routeS: 1200});
  assert.equal(p.leaveAt, T - 24 * 60000);
  assert.equal(p.latestLeaveAt, T - 20 * 60000);
  const q = planLeave({arriveBy: T, routeS: 1210});
  assert.equal(q.latestLeaveAt, T - 21 * 60000, 'rounded earlier, never later');
  assert.equal(p.mode, 'arrive_by');
});

test('leave at: typical arrival with a good-day to slow-day range', () => {
  const p = planArrive({departAt: T, routeS: 1200, personal: personal()});
  assert.deepEqual([p.earliestArriveAt, p.arriveAt, p.latestArriveAt].map(t => (t - T) / 60000), [22, 23, 27]);
});

test('leaveBy asks for a traffic forecast at the first-guess departure when traffic is on', async () => {
  const calls = [];
  const routeFn = async o => { calls.push(o.departAt ?? null); return o.departAt ? {departAt: o.departAt, routes: [{durationS: 1500, trafficAware: true}]} : {routes: [{durationS: 1200, trafficAware: true}]}; };
  let asked;
  const p = await leaveBy({arriveBy: T, origin: [39, -94], destination: [39.1, -94], now: T - 3 * 3600000}, routeFn, (when, s) => { asked = [when.getTime(), s]; return null; });
  assert.deepEqual(calls, [null, T - 1200000]);
  assert.equal(p.basis, 'traffic_forecast');
  assert.equal(p.driveS, 1500);
  assert.deepEqual(asked, [T - 1200000, 1500]);
  assert.equal(p.late, false);
});

test('leaveBy without traffic, or too close to now, plans from the plain route and flags lateness', async () => {
  const plain = async () => ({routes: [{durationS: 1200, trafficAware: false}]});
  const p = await leaveBy({arriveBy: T, origin: [39, -94], destination: [39.1, -94], now: T - 22 * 60000}, plain);
  assert.equal(p.basis, 'route');
  assert.equal(p.tight, true, 'the safe time has passed');
  assert.equal(p.late, false);
  const late = await leaveBy({arriveBy: T, origin: [39, -94], destination: [39.1, -94], now: T - 10 * 60000}, plain);
  assert.equal(late.late, true);
  let n = 0;
  const near = async o => { n++; return {routes: [{durationS: 1200, trafficAware: true}]}; };
  await leaveBy({arriveBy: T, origin: [39, -94], destination: [39.1, -94], now: T - 20 * 60000 - 30000}, near);
  assert.equal(n, 1, 'no forecast for a departure under a minute away');
  const broken = async o => { if (o.departAt) throw Object.assign(new Error('x'), {code: 'network'}); return {routes: [{durationS: 1200, trafficAware: true}]}; };
  assert.equal((await leaveBy({arriveBy: T, origin: [39, -94], destination: [39.1, -94], now: T - 3600000}, broken)).basis, 'route');
});
