// js/voice.js: protected departure prompt, single pending slot, no stale speech. Fake speech engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoice} from '../js/voice.js';

function fakeEnv() {
  const env = {spoken: [], cancels: 0, current: null,
    speechSynthesis: {speak(u) { env.current = u; env.spoken.push(u.text); }, cancel() { env.cancels++; env.current = null; }},
    SpeechSynthesisUtterance: function (t) { this.text = t; }};
  env.finish = () => { const u = env.current; env.current = null; u?.onend?.(); };
  return env;
}
const mem = () => { const m = {}; return {getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }}; };

test('departure prompt is not interrupted; the first turn cue plays right after it', () => {
  const env = fakeEnv(), v = createVoice(env, mem());
  v.say('Head west on Main St', {protect: true});
  v.say('Turn left onto Cherry St');
  assert.deepEqual(env.spoken, ['Head west on Main St']);
  assert.equal(env.cancels, 1, 'only the cancel before the prompt itself');
  env.finish();
  assert.deepEqual(env.spoken, ['Head west on Main St', 'Turn left onto Cherry St']);
});

test('only the newest waiting cue plays (no queue of old instructions)', () => {
  const env = fakeEnv(), v = createVoice(env, mem());
  v.say('Head west', {protect: true});
  v.say('In 900 feet, turn right'); v.say('Turn right now');
  env.finish();
  assert.deepEqual(env.spoken, ['Head west', 'Turn right now']);
});

test('a waiting cue that has gone stale is dropped', async () => {
  const env = fakeEnv(), v = createVoice(env, mem());
  const realNow = Date.now; let t = realNow();
  Date.now = () => t;
  try {
    v.say('Head west', {protect: true});
    v.say('Turn right now');
    t += 5000; env.finish();
    assert.deepEqual(env.spoken, ['Head west']);
  } finally { Date.now = realNow; }
});

test('drop() discards a waiting cue but keeps the protected prompt playing; stop() silences everything', () => {
  const env = fakeEnv(), v = createVoice(env, mem());
  v.say('Head west', {protect: true}); v.say('Turn right now');
  const c = env.cancels; v.drop();
  assert.equal(env.cancels, c, 'prompt not cancelled'); env.finish();
  assert.deepEqual(env.spoken, ['Head west']);
  v.say('In 900 feet, turn right'); v.stop();
  assert.equal(env.current, null); assert.equal(v.busyProtected, false);
});

test('without a protected prompt each cue replaces the previous one; mute silences', () => {
  const env = fakeEnv(), v = createVoice(env, mem());
  v.say('A'); v.say('B');
  assert.deepEqual(env.spoken, ['A', 'B']); assert.equal(env.cancels, 2);
  v.set(false); v.say('C');
  assert.deepEqual(env.spoken, ['A', 'B']);
});
