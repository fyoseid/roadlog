// When the app may ask for a new route (Claude, app layer). Pure logic, no DOM or network.
// The navigator (js/nav/progress.js) only reports that a reroute is warranted; this decides when to send one.
import {NAV} from './config.js';

// Decides whether a reroute request may start: one at a time, never within the cooldown,
// never on a demo drive, never while GPS is weak or lost.
export function createRerouteGate({cooldownMs = NAV.rerouteCooldownMs, demo = false} = {}) {
  let lastAt = -Infinity, inFlight = null;
  return {
    allow(now, gps) { return !demo && !inFlight && gps === 'ok' && now - lastAt >= cooldownMs; },
    begin(now) { lastAt = now; inFlight = new AbortController(); return inFlight; },
    end(ctl) { if (inFlight === ctl) inFlight = null; },
    cancel() { inFlight?.abort(); inFlight = null; },
    get busy() { return !!inFlight; },
  };
}
