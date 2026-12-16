// Stateful but provider-independent navigation progress.
// Feed accepted GPS positions into update(); the caller owns GPS permissions,
// reroute requests, route replacement, and UI presentation.

import {cumulative} from '../geo.js';
import {matchPosition} from './matching.js';

const finite = Number.isFinite;

function prepareRoute(route) {
  if (!route || !Array.isArray(route.coords) || route.coords.length < 2)
    throw new TypeError('route must contain at least two coordinates');
  const cum = Array.isArray(route.cum) && route.cum.length === route.coords.length
    ? route.cum.slice() : cumulative(route.coords);
  const measuredDistance = cum[cum.length - 1] || 0;
  const distanceM = finite(route.distance) && route.distance > 0 ? route.distance : measuredDistance;
  return {...route, cum, distance: distanceM};
}

export function createRouteProgress(inputRoute, options = {}) {
  const route = prepareRoute(inputRoute);
  const cfg = {
    offRouteM: finite(options.offRouteM) ? options.offRouteM : 55,
    offRouteFixes: Number.isInteger(options.offRouteFixes) ? Math.max(1, options.offRouteFixes) : 3,
    rerouteCooldownMs: finite(options.rerouteCooldownMs) ? Math.max(0, options.rerouteCooldownMs) : 12000,
    maxAccuracyM: finite(options.maxAccuracyM) ? options.maxAccuracyM : 50,
    backtrackToleranceM: finite(options.backtrackToleranceM) ? Math.max(0, options.backtrackToleranceM) : 20,
    arriveRadiusM: finite(options.arriveRadiusM) ? Math.max(0, options.arriveRadiusM) : 35,
  };

  let progressM = 0;
  let segmentIndex = 0;
  let offRouteCount = 0;
  let lastRerouteAt = -Infinity;
  let lastAcceptedAt = null;
  let gpsLost = false;
  let lastMatch = null;

  function snapshot(extra = {}) {
    const remainingM = Math.max(0, route.distance - progressM);
    const ratio = route.distance > 0 ? Math.max(0, Math.min(1, remainingM / route.distance)) : 0;
    return {
      progressM,
      remainingM,
      remainingDurationS: finite(route.duration) ? Math.max(0, route.duration * ratio) : null,
      progressFraction: route.distance > 0 ? Math.min(1, progressM / route.distance) : 0,
      offRoute: offRouteCount >= cfg.offRouteFixes,
      offRouteCount,
      arrived: remainingM <= cfg.arriveRadiusM,
      gpsLost,
      match: lastMatch,
      ...extra,
    };
  }

  function update(position, meta = {}) {
    const accuracy = meta.accuracyM ?? meta.accuracy;
    const timestamp = finite(meta.timestamp) ? meta.timestamp : Date.now();
    if (!Array.isArray(position) || position.length < 2 || !position.every(finite))
      return snapshot({accepted: false, reason: 'invalid-position'});
    if (finite(accuracy) && accuracy > cfg.maxAccuracyM)
      return snapshot({accepted: false, reason: 'poor-accuracy'});
    if (lastAcceptedAt != null && timestamp < lastAcceptedAt)
      return snapshot({accepted: false, reason: 'stale-fix'});

    const match = matchPosition(route, position, {previousSegmentIndex: segmentIndex});
    lastAcceptedAt = timestamp;
    gpsLost = false;
    lastMatch = match;

    if (match.distanceM > cfg.offRouteM) {
      offRouteCount++;
    } else {
      offRouteCount = 0;
      // Do not let a noisy fix move the user backwards along the planned route.
      // Small backward movements are ignored; meaningful forward movement wins.
      progressM = Math.max(progressM, match.alongM - cfg.backtrackToleranceM);
      progressM = Math.min(route.distance, progressM);
      segmentIndex = match.segmentIndex;
    }

    const canReroute = offRouteCount >= cfg.offRouteFixes &&
      timestamp - lastRerouteAt >= cfg.rerouteCooldownMs;
    if (canReroute) lastRerouteAt = timestamp;
    return snapshot({accepted: true, shouldReroute: canReroute});
  }

  function markGpsLost() {
    gpsLost = true;
    return snapshot({accepted: false, reason: 'gps-lost'});
  }

  return {
    update,
    markGpsLost,
    snapshot: () => snapshot(),
    get route() { return route; },
  };
}
