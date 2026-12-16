// Temporary navigator (Claude, Phase 1). Pure logic: no DOM, map, voice or storage.
// It is the app's original snap/off-route/arrival logic moved behind the NavState interface in
// docs/NAV-CONTRACT.md, so app.js already talks to "a navigator". When ChatGPT's js/nav/progress.js
// (createNavigator) lands, app.js swaps the import and this file is deleted.
import {NAV} from './config.js';
import {hav, snap} from './geo.js';

// proposed config keys gpsLostS / weakAccuracyM (config.js is shared, so they live here until agreed)
export const GPS_LOST_S = 10, WEAK_ACC_M = 50;

export function createLegacyNavigator(route, destination, cfg = {}) {
  const c = {lostS: GPS_LOST_S, weakM: WEAK_ACC_M, offM: NAV.offRouteM, offFixes: NAV.offRouteFixes, arriveM: NAV.arriveRadiusM, ...cfg};
  let r = route, off = 0, lastFixT = null, last = null;
  return {
    setRoute(nr) { r = nr; off = 0; },
    // fix: {lat, lon, acc, speed, t} or null (watchdog tick with no new fix)
    update(fix, now) {
      if (!fix) {
        const lost = lastFixT == null || (now - lastFixT) / 1000 >= c.lostS;
        return last ? {...last, gps: lost ? 'lost' : last.gps, reroute: null} : {gps: lost ? 'lost' : 'ok', reroute: null};
      }
      lastFixT = now;
      const p = [fix.lat, fix.lon], weak = !(fix.acc <= c.weakM);
      const sn = snap(r, p), total = r.cumM[r.cumM.length - 1];
      const remainingM = Math.max(0, total - sn.along);
      if (!weak) off = sn.dist > c.offM ? off + 1 : 0;   // weak fixes neither raise nor clear the count
      let i = r.steps.findIndex((st, k) => k > 0 && st.atM > sn.along + 8); if (i < 0) i = r.steps.length - 1;
      const remainingS = r.durationS * (total ? remainingM / total : 0);  // provider's own pace, scaled by distance left
      last = {
        alongM: sn.along, remainingM, remainingS, etaMs: now + remainingS * 1000,
        stepIndex: i, toManeuverM: Math.max(0, r.steps[i].atM - sn.along), step: r.steps[i], nextStep: r.steps[i + 1] || null,
        snapped: p, offsetM: sn.dist, segIndex: sn.i,
        routeState: off >= c.offFixes ? 'off_route' : off > 0 ? 'uncertain' : 'on_route',
        gps: weak ? 'weak' : 'ok',
        arrived: hav(p, destination) < c.arriveM || (remainingM < 25 && sn.dist < 40),
        reroute: off >= c.offFixes ? {reason: 'off_route'} : null,
      };
      return last;
    },
  };
}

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
