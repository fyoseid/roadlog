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
  const measuredCum = cumulative(geometry);
  const cumM = Array.isArray(route.cumM) && route.cumM.length === geometry.length
    ? route.cumM.slice() : Array.isArray(route.cum) && route.cum.length === geometry.length
      ? route.cum.slice() : measuredCum;
  const measuredM = measuredCum[measuredCum.length - 1];
  const distanceM = finite(route.distanceM) && route.distanceM > 0 ? route.distanceM
    : finite(route.distance) && route.distance > 0 ? route.distance : measuredM;
  const durationS = finite(route.durationS) ? route.durationS : finite(route.duration) ? route.duration : 0;
  const steps = (Array.isArray(route.steps) ? route.steps : []).map((step, order) => ({...step, _order: order}))
    .sort((a, b) => (a.atM ?? a.at ?? 0) - (b.atM ?? b.at ?? 0) || a._order - b._order)
    .map(({_order, ...step}, index) => ({...step, index}));
  return {...route, geometry, coords: geometry, cumM, cum: cumM, distanceM, distance: distanceM,
    durationS, duration: durationS, steps, _measuredM: measuredM};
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
  let alongM = 0, segIndex = 0, offCount = 0, wrongCount = 0;
  let lastFixAt = null, firstUpdateAt = null, lastProgressAt = null, lastMatch = null, lastFix = null, gps = 'weak';
  let rejectedJump = false;

  function stepIndexAt(distance) {
    const future = route.steps.findIndex((item, i) => i > 0 && (item.atM ?? item.at ?? 0) > distance + 8);
    return future >= 0 ? future : Math.max(0, route.steps.length - 1);
  }

  function snapshot(nowMs, reroute = null) {
    const measuredProgress = clamp(alongM, 0, route._measuredM);
    const fraction = route._measuredM > 0 ? measuredProgress / route._measuredM : 0;
    const providerProgress = fraction * route.distanceM;
    const remainingM = Math.max(0, route.distanceM - providerProgress);
    const remainingS = Math.max(0, route.durationS * (1 - fraction));
    const index = stepIndexAt(measuredProgress);
    const step = route.steps[index] || null;
    const nextStep = route.steps[index + 1] || null;
    const atM = step ? (step.atM ?? step.at ?? 0) : route.distanceM;
    const toManeuverM = Math.max(0, atM - measuredProgress);
    const destination = route.geometry[route.geometry.length - 1];
    const destinationDistanceM = lastFix ? hav([lastFix.lat, lastFix.lon], destination) : Infinity;
    const arrived = gps === 'ok' && remainingM <= cfg.arriveRadiusM && destinationDistanceM <= cfg.arriveRadiusM;
    return {
      alongM: measuredProgress, remainingM, remainingS,
      etaMs: finite(nowMs) ? nowMs + remainingS * 1000 : null,
      stepIndex: index, toManeuverM, step, nextStep,
      snapped: lastMatch?.snapped || null,
      offsetM: lastMatch?.distanceM ?? null,
      segIndex: lastMatch?.segmentIndex ?? segIndex,
      routeState: offCount >= cfg.offRouteFixes ? 'off_route' : offCount > 0 || !lastMatch || rejectedJump ? 'uncertain' : 'on_route',
      gps, arrived, reroute: arrived ? null : reroute,
    };
  }

  function update(fix, nowMs = Date.now()) {
    rejectedJump = false;
    if (!finite(nowMs)) nowMs = Date.now();
    if (firstUpdateAt == null) firstUpdateAt = nowMs;
    if (!fix) {
      if (lastFixAt == null ? nowMs - firstUpdateAt >= cfg.gpsLostS * 1000
        : nowMs - lastFixAt >= cfg.gpsLostS * 1000) gps = 'lost';
      return snapshot(nowMs);
    }
    if (!validFix(fix)) return snapshot(nowMs);
    if (finite(fix.t) && lastFixAt != null && fix.t < lastFixAt) return snapshot(nowMs);
    // Any fresh, valid fix keeps the GPS watchdog alive, even when its accuracy is weak.
    lastFixAt = finite(fix.t) ? fix.t : nowMs;
    if (!finite(fix.acc) || fix.acc > cfg.weakAccuracyM) {
      gps = 'weak';
      return snapshot(nowMs);
    }

    const match = matchPosition(route, [fix.lat, fix.lon], {previousSegmentIndex: segIndex, preferForward: lastMatch != null});
    gps = 'ok';

    // Reject physically implausible forward jumps before they can move the
    // monotonic route cursor to the destination. This is a navigation guard,
    // separate from trip-statistics filtering in tracker.js.
    const fixAt = finite(fix.t) ? fix.t : nowMs;
    if (lastProgressAt != null) {
      const elapsedS = Math.max(0, (fixAt - lastProgressAt) / 1000);
      const reportedSpeed = finite(fix.speed) && fix.speed >= 0 ? fix.speed : 0;
      const plausibleSpeed = Math.max(80, reportedSpeed * 2 + 20);
      const maxAdvanceM = plausibleSpeed * Math.max(elapsedS, 0.25) + 30;
      if (match.distanceM <= cfg.offRouteM && match.alongM - alongM > maxAdvanceM) {
        rejectedJump = true;
        return snapshot(nowMs);
      }
    }

    lastMatch = match;
    lastFix = {lat: fix.lat, lon: fix.lon};
    segIndex = match.segmentIndex;

    if (match.distanceM > cfg.offRouteM) {
      offCount++;
    } else {
      offCount = 0;
      // Keep progress monotonic without subtracting a fixed offset from the matched car position.
      alongM = Math.max(alongM, match.alongM);
      alongM = clamp(alongM, 0, route._measuredM);
      lastProgressAt = fixAt;
    }

    let reroute = null;
    if (offCount >= cfg.offRouteFixes) reroute = {reason: 'off_route'};
    const heading = finite(fix.heading) ? fix.heading : finite(fix.course) ? fix.course : null;
    const speed = finite(fix.speed) ? fix.speed : 0;
    if (heading != null && speed >= 2 && match.distanceM <= cfg.offRouteM) {
      const delta = Math.abs(((heading - match.bearing + 540) % 360) - 180);
      wrongCount = delta >= cfg.wrongWayAngleDeg ? wrongCount + 1 : 0;
      if (wrongCount >= cfg.wrongWayFixes && !reroute) reroute = {reason: 'wrong_way'};
    } else wrongCount = 0;

    return snapshot(nowMs, reroute);
  }

  function setRoute(nextRoute) {
    route = prepareRoute(nextRoute);
    alongM = 0; segIndex = 0; offCount = 0; wrongCount = 0; lastProgressAt = null; lastMatch = null; lastFix = null; rejectedJump = false;
  }

  return {update, setRoute, get route() { return route; }};
}
