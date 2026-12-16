// App-side reroute rules (js/reroute.js): the navigator says "reroute", this decides when to send one.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRerouteGate} from '../js/reroute.js';

test('reroute gate: cooldown, one at a time, demo and GPS rules, cancel', () => {
  const g = createRerouteGate({cooldownMs: 12000});
  assert.equal(g.allow(0, 'ok'), true);
  assert.equal(g.allow(0, 'weak'), false); assert.equal(g.allow(0, 'lost'), false);
  const c1 = g.begin(0);
  assert.equal(g.allow(20000, 'ok'), false, 'one request at a time');
  g.end(c1);
  assert.equal(g.allow(11999, 'ok'), false, 'cooldown');
  assert.equal(g.allow(12000, 'ok'), true);
  const c2 = g.begin(12000); g.cancel();
  assert.equal(c2.signal.aborted, true); assert.equal(g.busy, false);
  g.end(c2);
  assert.equal(createRerouteGate({demo: true}).allow(0, 'ok'), false);
});
