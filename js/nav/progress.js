// Provider-independent navigation progress. No DOM, timers, network, or reroute side effects.
import {cumulative, hav} from '../geo.js';
import {matchPosition} from './matching.js';

const finite = Number.isFinite;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const validFix = f => f && finite(f.lat) && finite(f.lon) &&
  Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180;

function prepareRoute(route) {
  const geometry = route?.geometry || route?.coords;
  if (!Array.isArray(geometry) || geometry.length < 2)
    throw new TypeError('route must contain at least two geometry points');
  if (!geometry.every(point => Array.isArray(point) && point.length >= 2 &&
      finite(point[0]) && finite(point[1]) && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180))
    throw new TypeError('route contains an invalid coordinate');

  const measuredCum = cumulative(geometry);
  const measuredM = measuredCum[measuredCum.length - 1];
  const suppliedCum = Array.isArray(route.cumM) ? route.cumM : route.cum;
  const validCum = Array.isArray(suppliedCum) && suppliedCum.length === geometry.length &&
    suppliedCum.every(finite) && suppliedCum[0] === 0 &&
    suppliedCum.every((value, i) => i === 0 || value >= suppliedCum[i - 1]) &&
    Math.abs(suppliedCum[suppliedCum.length - 1] - measuredM) <= Math.max(5, measuredM * 0.01);
  const cumM = validCum ? suppliedCum.slice() : measuredCum;
  const distanceM = finite(route.distanceM) && route.distanceM > 0 ? route.distanceM
    : finite(route.distance) && route.distance > 0 ? route.distance : measuredM;
  const rawDurationS = finite(route.durationS) ? route.durationS : route.duration;
  const durationS = finite(rawDurationS) && rawDurationS >= 0 ? rawDurationS : 0;
  const steps = (Array.isArray(route.steps) ? route.steps : [])
    .map((step, order) => {
      const rawAtM = finite(step.atM) ? step.atM : finite(step.at) ? step.at : 0;
      return {...step, _order: order, _atM: clamp(rawAtM, 0, measuredM)};
    })
    .sort((a, b) => a._atM - b._atM || a._order - b._order)
    .map(({_order, _atM, ...step}, index) => ({...step, index, atM: _atM}));
  return {...route, geometry, coords: geometry, cumM, cum: cumM, distanceM, distance: distanceM,
    durationS, duration: durationS, steps, _measuredM: measuredM, _source: route};
}

export function createNavigator(inputRoute, config = {}) {
  let route = prepareRoute(inputRoute);
  const cfg = {
    arriveRadiusM: finite(config.arriveRadiusM) ? config.arriveRadiusM : 35,
    offRouteM: finite(config.offRouteM) ? config.offRouteM : 55,
    offRouteFixes: Number.isInteger(config.offRouteFixes) ? Math.max(1, config.offRouteFixes) : 3,
    gpsLostS: finite(config.gpsLostS) ? config.gpsLostS : 10,
    weakAccuracyM: finite(config.weakAccuracyM) ? config.weakAccuracyM : 50,
    wrongWayAngleDeg: finite(config.wrongWayAngleDeg) ? config.wrongWayAngleDeg : 135,
    wrongWayFixes: Number.isInteger(config.wrongWayFixes) ? Math.max(1, config.wrongWayFixes) : 2,
  };
  // off-route also needs this long away from the route (as long as offRouteFixes take at one fix
  // per second), so a phone sending 5 fixes a second can't trigger a reroute in 0.4 s
  cfg.offRouteMinS = finite(config.offRouteMinS) ? Math.max(0, config.offRouteMinS) : cfg.offRouteFixes - 1;
  let alongM = 0, segIndex = 0, offCount = 0, wrongCount = 0;
  let lastFixAt = null, firstUpdateAt = null, lastProgressAt = null, lastMatch = null, lastFix = null, gps = 'weak';
  let rejectedJump = false, offSince = null;
  // Phone clock skew: some devices stamp fixes seconds AHEAD of the system clock. A steady future
  // offset, confirmed by 3 fixes whose spacing matches wall-clock spacing, is learned and removed.
  // Fixes stamped behind the clock are never learned (a delayed stream looks the same) and stay
  // rejected once 10 s old; a replayed burst of old fixes is rejected too.
  let skewMs = 0, skewKnown = false, skewCand = [], lastInRangeAt = -Infinity;
  const gpsAgeMs = cfg.gpsLostS * 1000;
  let fixAgeMs = null;

  function stepIndexAt(distance) {
    const future = route.steps.findIndex((item, i) => i > 0 && (item.atM ?? item.at ?? 0) > distance + 8);
    return future >= 0 ? future : Math.max(0, route.steps.length - 1);
  }

  function snapshot(nowMs, reroute = null, allowArrival = false) {
    const measuredProgress = clamp(alongM, 0, route._measuredM);
    const fraction = route._measuredM > 0 ? measuredProgress / route._measuredM : 0;
    const providerProgress = fraction * route.distanceM;
    const remainingM = Math.max(0, route.distanceM - providerProgress);
    let remainingS = Math.max(0, route.durationS * (1 - fraction));
    // Fresh traffic time from a periodic check (traffic.js refreshTraffic), scaled to what is left since then
    const live = route._source?.liveTraffic;
    if (live && finite(live.remainingS) && finite(live.alongM) && measuredProgress >= live.alongM - 50) {
      const span = Math.max(1, route._measuredM - live.alongM);
      remainingS = Math.max(0, live.remainingS * clamp((route._measuredM - measuredProgress) / span, 0, 1));
    }
    const index = stepIndexAt(measuredProgress);
    const step = route.steps[index] || null;
    const nextStep = route.steps[index + 1] || null;
    const atM = step ? (step.atM ?? step.at ?? 0) : route.distanceM;
    const toManeuverM = Math.max(0, atM - measuredProgress);
    const destination = route.geometry[route.geometry.length - 1];
    const destinationDistanceM = lastFix ? hav([lastFix.lat, lastFix.lon], destination) : Infinity;
    // multi-stop routes: a stop counts as reached once progress is within 15 m of it or past it
    const stopLegs = (route.legs || []).filter(l => !l.final && finite(l.endAtM));
    const stopsPassed = stopLegs.filter(l => l.endAtM <= measuredProgress + 15).length;
    const upcoming = stopLegs[stopsPassed];
    const nextStop = upcoming ? {index: stopsPassed, toM: Math.max(0, upcoming.endAtM - measuredProgress), location: upcoming.stop} : null;
    const arrived = allowArrival && gps === 'ok' && offCount === 0 && wrongCount === 0 && remainingM <= cfg.arriveRadiusM && destinationDistanceM <= cfg.arriveRadiusM;
    return {
      alongM: measuredProgress, remainingM, remainingS,
      etaMs: finite(nowMs) ? nowMs + remainingS * 1000 : null,
      stepIndex: index, toManeuverM, step, nextStep, stopsPassed, nextStop,
      snapped: lastMatch?.snapped || null,
      offsetM: lastMatch?.distanceM ?? null,
      segIndex: lastMatch?.segmentIndex ?? segIndex,
      fixAgeMs,
      routeState: (offCount >= cfg.offRouteFixes && offSince != null && (lastFixAt - offSince) / 1000 >= cfg.offRouteMinS) || wrongCount >= cfg.wrongWayFixes ? 'off_route' : offCount > 0 || wrongCount > 0 || !lastMatch || rejectedJump ? 'uncertain' : 'on_route',
      gps, arrived, fixAccepted: allowArrival, reroute: arrived ? null : reroute,
    };
  }

  function update(fix, nowMs = Date.now()) {
    if (!finite(nowMs)) nowMs = Date.now();
    if (firstUpdateAt == null) firstUpdateAt = nowMs;
    if (!fix) {
      if (lastFixAt == null ? nowMs - firstUpdateAt >= cfg.gpsLostS * 1000
        : nowMs - lastFixAt >= cfg.gpsLostS * 1000) gps = 'lost';
      return snapshot(nowMs);
    }
    let age = nowMs - fix.t - skewMs;
    if (finite(fix.t) && validFix(fix)) {
      if (age >= -1000 && age < gpsAgeMs) { lastInRangeAt = nowMs; skewCand = []; if (skewKnown && age < 0) skewMs += age, age = 0; }
      // Only fixes stamped AHEAD of the clock can teach an offset: a future time can't come from
      // delay. A steady lag behind the clock looks exactly like a delayed (buffered) stream, which
      // must never drive guidance or arrival, so those fixes stay rejected as stale.
      else if (age < -1000 && nowMs - lastInRangeAt > gpsAgeMs) {
        const prev = skewCand[skewCand.length - 1];
        if (prev && !(fix.t > prev.t && Math.abs((fix.t - prev.t) - (nowMs - prev.now)) <= 1500)) skewCand = [];
        skewCand.push({t: fix.t, now: nowMs, off: nowMs - fix.t});
        if (skewCand.length >= 3) {
          skewMs = Math.min(...skewCand.map(c => c.off)); skewKnown = true; skewCand = [];
          age = nowMs - fix.t - skewMs; lastInRangeAt = nowMs;
        }
      }
    }
    if (!validFix(fix) || !finite(fix.acc) || fix.acc < 0 || !finite(fix.t) || age >= gpsAgeMs || age < -1000 || (lastFixAt != null && fix.t <= lastFixAt)) {
      // Never let malformed coordinates preserve an earlier "GPS ok" state.
      // Keep the last accepted position for display, but pause guidance until
      // a fresh, valid fix arrives. The watchdog can still progress to "lost".
      gps = nowMs - (lastFixAt ?? firstUpdateAt) >= gpsAgeMs ? 'lost' : 'weak';
      offCount = wrongCount = 0; offSince = null;
      return snapshot(nowMs);
    }
    rejectedJump = false;
    fixAgeMs = Math.max(0, age);
    // Any fresh, valid fix keeps the GPS watchdog alive, even when its accuracy is weak.
    lastFixAt = finite(fix.t) ? fix.t : nowMs;
    if (fix.acc > cfg.weakAccuracyM) {
      gps = 'weak';
      offCount = wrongCount = 0; offSince = null;
      return snapshot(nowMs);
    }

    const heading = finite(fix.heading) ? fix.heading : finite(fix.course) ? fix.course : null;
    const speed = finite(fix.speed) && fix.speed >= 0 && fix.speed <= 67 ? fix.speed : 0;
    const match = matchPosition(route, [fix.lat, fix.lon], {
      previousSegmentIndex: segIndex, preferForward: lastMatch != null,
      ...(heading != null && speed >= 2 ? {heading} : {}),
    });
    gps = 'ok';

    // Reject physically implausible forward jumps before they can move the
    // monotonic route cursor to the destination. This is a navigation guard,
    // separate from trip-statistics filtering in tracker.js.
    const fixAt = finite(fix.t) ? fix.t : nowMs;
    if (lastProgressAt != null) {
      const elapsedS = Math.max(0, (fixAt - lastProgressAt) / 1000);
      const reportedSpeed = speed;
      const plausibleSpeed = Math.min(90, Math.max(80, reportedSpeed * 2 + 20));
      const maxAdvanceM = plausibleSpeed * Math.max(elapsedS, 0.25) + 30;
      if (match.distanceM <= cfg.offRouteM && match.alongM - alongM > maxAdvanceM) {
        rejectedJump = true;
        return snapshot(nowMs);
      }
    }

    lastMatch = match;
    lastFix = {lat: fix.lat, lon: fix.lon};
    segIndex = match.segmentIndex;

    // a fix that may be 30 m off needs to be further from the route before it counts as "off"
    const offLimitM = cfg.offRouteM + Math.max(0, fix.acc - 15);
    if (match.distanceM > offLimitM) {
      offCount++;
      if (offSince == null) offSince = fixAt;
    } else {
      offCount = 0; offSince = null;
      // Keep progress monotonic without subtracting a fixed offset from the matched car position.
      alongM = Math.max(alongM, match.alongM);
      alongM = clamp(alongM, 0, route._measuredM);
      lastProgressAt = fixAt;
    }

    let reroute = null;
    const offLong = offSince != null && (fixAt - offSince) / 1000 >= cfg.offRouteMinS;
    if (offCount >= cfg.offRouteFixes && offLong) reroute = {reason: 'off_route'};
    if (heading != null && speed >= 2 && match.distanceM <= cfg.offRouteM) {
      const delta = Math.abs(((heading - match.bearing + 540) % 360) - 180);
      wrongCount = delta >= cfg.wrongWayAngleDeg ? wrongCount + 1 : 0;
      if (wrongCount >= cfg.wrongWayFixes && !reroute) reroute = {reason: 'wrong_way'};
    } else wrongCount = 0;

    return snapshot(nowMs, reroute, true);
  }

  function setRoute(nextRoute) {
    route = prepareRoute(nextRoute);
    alongM = 0; segIndex = 0; offCount = 0; offSince = null; wrongCount = 0; lastProgressAt = null; lastMatch = null; lastFix = null; rejectedJump = false;
  }

  return {update, setRoute, get route() { return route; }};
}
