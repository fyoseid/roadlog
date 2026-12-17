// When the app may ask for a new route (Claude, app layer). Pure logic, no DOM or network.
// The navigator (js/nav/progress.js) only reports that a reroute is warranted; this decides when to send one.
import {NAV} from './config.js';
import {hav} from './geo.js';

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

// Whether a reroute answer may replace the current route. The old route is kept (never left empty) unless:
//  - the car is still off or uncertain on the old route (back on it: 'on_route', no needless "Route updated"),
//  - the latest GPS is reliable: navigator says 'ok' and the fix is fresh ('unreliable' otherwise),
//  - the car hasn't moved far from where the request started ('moved': the answer starts behind the car;
//    the next request after the cooldown will start from where the car is).
// Returns 'apply' | 'on_route' | 'unreliable' | 'moved'. Without ctx only the route state is checked.
export function rerouteDecision(navState, ctx = {}) {
  if (!navState || navState.routeState === 'on_route') return 'on_route';
  const {from, fix, nowMs, maxMoveM = 300, maxFixAgeMs = 3000} = ctx;
  if (fix !== undefined || nowMs !== undefined) {
    if (navState.gps !== 'ok' || !fix || !Number.isFinite(fix.t) || !Number.isFinite(nowMs)) return 'unreliable';
    const age = Number.isFinite(navState.fixAgeMs) ? navState.fixAgeMs : nowMs - fix.t;
    if (age > maxFixAgeMs) return 'unreliable';
    if (Array.isArray(from) && Number.isFinite(fix.lat) && Number.isFinite(fix.lon) && hav(from, [fix.lat, fix.lon]) > maxMoveM) return 'moved';
  }
  return 'apply';
}
export function rerouteStillNeeded(navState, ctx) {
  return rerouteDecision(navState, ctx) === 'apply';
}

// Stops a reroute must still visit: every stop of the current route not yet reached, in order.
// Rerouting must never silently drop a stop, so pass these as provider.route({stops}).
export function remainingStops(route, navState) {
  const stops = Array.isArray(route?.stops) ? route.stops : [];
  const passed = Number.isInteger(navState?.stopsPassed) ? navState.stopsPassed : 0;
  return stops.slice(Math.max(0, Math.min(passed, stops.length))).map(p => p.slice());
}
