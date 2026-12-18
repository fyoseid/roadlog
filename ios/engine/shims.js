// Minimal browser globals for running the Roadlog engine inside JavaScriptCore on iPhone.
// The native app provides `__native` (timers, network, storage, logging). In Node tests a fake is used.
// Only what the engine actually uses is shimmed; nothing here touches the DOM.
const N = globalThis.__native;

if (typeof globalThis.setTimeout !== 'function' && N) {
  let next = 1; const cbs = new Map();
  globalThis.__fireTimer = id => { const f = cbs.get(id); cbs.delete(id); if (f) f(); };
  globalThis.setTimeout = (fn, ms = 0) => { const id = next++; cbs.set(id, fn); N.setTimeout(id, Math.max(0, +ms || 0)); return id; };
  globalThis.clearTimeout = id => { if (cbs.delete(id)) N.clearTimeout(id); };
}

if (typeof globalThis.AbortController !== 'function') {
  class Signal {
    constructor() { this.aborted = false; this.reason = undefined; this._l = []; }
    addEventListener(t, f) { if (t === 'abort') this._l.push(f); }
    removeEventListener(t, f) { this._l = this._l.filter(x => x !== f); }
    throwIfAborted() { if (this.aborted) throw this.reason; }
  }
  globalThis.AbortController = class AbortController {
    constructor() { this.signal = new Signal(); }
    abort(reason) {
      const s = this.signal; if (s.aborted) return;
      s.aborted = true; s.reason = reason ?? Object.assign(new Error('Aborted'), {name: 'AbortError'});
      for (const f of s._l.splice(0)) { try { f({type: 'abort'}); } catch {} }
    }
  };
}

if (typeof globalThis.fetch !== 'function' && N) {
  let next = 1; const pending = new Map();
  // native calls back with (id, status, bodyText) or (id, -1, errorMessage)
  globalThis.__fetchDone = (id, status, body) => {
    const p = pending.get(id); if (!p) return; pending.delete(id);
    if (status < 0) p.reject(Object.assign(new TypeError('Network request failed: ' + body), {name: 'TypeError'}));
    else p.resolve({ok: status >= 200 && status < 300, status, headers: {get: () => null}, json: async () => JSON.parse(body), text: async () => body});
  };
  globalThis.fetch = (url, opts = {}) => new Promise((resolve, reject) => {
    const id = next++, signal = opts.signal;
    if (signal?.aborted) return reject(signal.reason);
    pending.set(id, {resolve, reject});
    signal?.addEventListener('abort', () => { if (pending.delete(id)) { N.cancelFetch(id); reject(signal.reason); } });
    N.fetch(id, String(url), opts.method || 'GET');
  });
}

if (typeof globalThis.localStorage === 'undefined' && N) {
  globalThis.localStorage = {
    getItem: k => { const v = N.storageGet(String(k)); return v == null ? null : String(v); },
    setItem: (k, v) => N.storageSet(String(k), String(v)),
    removeItem: k => N.storageSet(String(k), null),
  };
}
if (typeof globalThis.console === 'undefined' && N) globalThis.console = {log: (...a) => N.log(a.join(' ')), warn: (...a) => N.log(a.join(' ')), error: (...a) => N.log(a.join(' '))};
