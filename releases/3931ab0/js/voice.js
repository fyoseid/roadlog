// Spoken output. One utterance at a time, never a queue of old instructions.
// say(text, {protect: true}) marks an utterance that must not be cut off (the departure prompt):
// while it plays, a later say() waits in a single slot (the newest replaces the older) and plays
// right after, unless it has gone stale (older than PENDING_MAX_MS) or stop() was called.
const PENDING_MAX_MS = 4000;

export function createVoice(env = globalThis, store = env.localStorage) {
  let on = true;
  try { on = store?.getItem('roadlog.voice') !== 'off'; } catch (e) {}
  let protectedUntil = 0, pending = null, timer = null;
  const synth = () => env.speechSynthesis;
  const now = () => Date.now();
  function speak(text, onDone) {
    const u = new env.SpeechSynthesisUtterance(text); u.rate = 1.02;
    if (onDone) { u.onend = onDone; u.onerror = onDone; }
    synth().speak(u);
  }
  function release() {
    if (!protectedUntil) return;
    protectedUntil = 0; clearTimeout(timer); timer = null;
    const p = pending; pending = null;
    if (p && now() - p.at <= PENDING_MAX_MS && on) { try { synth().cancel(); speak(p.text); } catch (e) {} }
  }
  const v = {
    get on() { return on; },
    get busyProtected() { return !!protectedUntil; },
    set(x) { on = x; try { store?.setItem('roadlog.voice', x ? 'on' : 'off'); } catch (e) {} if (!x) v.stop(); },
    say(text, {protect = false} = {}) {
      if (!on || !text || !synth()) return;
      try {
        if (protectedUntil && !protect) { pending = {text, at: now()}; return; }   // don't interrupt; newest waits
        synth().cancel(); pending = null;
        if (protect) {
          protectedUntil = now() + 1500 + text.length * 90;                     // fallback if onend never fires
          clearTimeout(timer); timer = setTimeout(release, protectedUntil - now());
          speak(text, release);
        } else speak(text);
      } catch (e) {}
    },
    // drop guidance speech that is no longer valid, without cutting off a protected prompt
    drop() { pending = null; if (!protectedUntil) { try { synth()?.cancel(); } catch (e) {} } },
    stop() { pending = null; protectedUntil = 0; clearTimeout(timer); timer = null; try { synth()?.cancel(); } catch (e) {} },
  };
  return v;
}

export const voice = createVoice(typeof window !== 'undefined' ? window : {});
