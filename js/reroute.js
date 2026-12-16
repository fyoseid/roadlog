// When the app may ask for a new route (Claude, app layer). Pure logic, no DOM or network.
// The navigator (js/nav/progress.js) only reports that a reroute is warranted; this decides when to send one.
import {NAV} from './config.js';

// Decides whether a reroute request may start: one at a time, never within the cooldown,
// never on a demo drive, never while GPS is weak or lost. After a failed request the wait doubles
// (12 s, 24 s, 48 s, up to 2 min) so a router outage isn't hammered; a success resets it.
export function createRerouteGate({cooldownMs = NAV.rerouteCooldownMs, demo = false, maxBackoffMs = 120000} = {}) {
  let lastAt = -Infinity, inFlight = null, failures = 0;
  const wait = () => Math.min(maxBackoffMs, cooldownMs * 2 ** failures);
  return {
    allow(now, gps) { return !demo && !inFlight && gps === 'ok' && now - lastAt >= wait(); },
    begin(now) { lastAt = now; inFlight = new AbortController(); return inFlight; },
    // ok: true after a new route was applied, false after a failed request (aborted ones don't count)
    end(ctl, ok) {
      if (inFlight === ctl) inFlight = null;
      if (ok === true) failures = 0;
      else if (ok === false && !ctl?.signal.aborted) failures = Math.min(failures + 1, 8);
    },
    cancel() { inFlight?.abort(); inFlight = null; },
    get busy() { return !!inFlight; },
    get waitMs() { return wait(); },
  };
}

// A reroute answer is only used if the car still needs it: if the driver got back on the route
// while the request was out, the old route is kept (no needless "Route updated").
export function rerouteStillNeeded(navState) {
  return !!navState && navState.routeState !== 'on_route';
}
