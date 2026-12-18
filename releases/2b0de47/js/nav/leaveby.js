// Leave-by and arrive-by planner (Claude, engine, build-order step 7).
// Combines the route's own estimate (a traffic forecast for that time when Mapbox is set up, otherwise
// the plain route time) with the driver's own trip history to the same place (js/stats.js predictTrip),
// and says which is which. Every answer is a range and is labelled an estimate.

export const LEAVE = Object.freeze({
  marginForecast: 0.10,   // extra on top of a traffic forecast for a slow day
  marginPlain: 0.20,      // extra on top of a route time that knows nothing about traffic
  minMarginS: 120,        // never less than 2 minutes of slack
  weight: Object.freeze({low: 0.34, medium: 0.5, high: 0.67}),  // how much your own trips count
  minLeadS: 60,           // a forecast is only asked for a departure at least this far ahead
});

const MIN = 60000;
const floorMin = t => Math.floor(t / MIN) * MIN;
const ceilMin = t => Math.ceil(t / MIN) * MIN;

// How long the drive should take: {driveS, lowS, highS, basis, sources}.
// routeS: the route's estimate. forecast: true when routeS is a traffic forecast for the time asked.
// personal: predictTrip() result or null.
export function estimateDrive({routeS, forecast = false, personal = null}) {
  if (!(routeS > 0)) throw Object.assign(new Error('routeS must be a positive number of seconds'), {code: 'bad_input'});
  const margin = Math.max(LEAVE.minMarginS, routeS * (forecast ? LEAVE.marginForecast : LEAVE.marginPlain));
  const routeKind = forecast ? 'traffic_forecast' : 'route';
  const sources = [{kind: routeKind, driveS: Math.round(routeS)}];
  let driveS = routeS, lowS = routeS, highS = routeS + margin;
  if (personal && personal.n > 0 && personal.medianS > 0) {
    const w = LEAVE.weight[personal.confidence] ?? LEAVE.weight.low;
    driveS = w * personal.medianS + (1 - w) * routeS;
    lowS = w * personal.lowS + (1 - w) * routeS;
    highS = w * personal.highS + (1 - w) * (routeS + margin);
    sources.push({kind: 'your_trips', driveS: personal.medianS, lowS: personal.lowS, highS: personal.highS,
      n: personal.n, confidence: personal.confidence, scope: personal.scope});
  }
  driveS = Math.round(driveS); lowS = Math.round(Math.min(lowS, driveS)); highS = Math.round(Math.max(highS, driveS));
  return {driveS, lowS, highS, basis: sources.length > 1 ? 'both' : routeKind, sources, estimate: true};
}

// Arrive by a time: when to leave. leaveAt is the safe time (on time even on a slow day);
// latestLeaveAt is the coin-flip time (on time on a typical day). Times are ms, whole minutes.
export function planLeave({arriveBy, routeS, forecast = false, personal = null}) {
  const e = estimateDrive({routeS, forecast, personal});
  const leaveAt = floorMin(arriveBy - e.highS * 1000);
  const latestLeaveAt = Math.max(leaveAt, floorMin(arriveBy - e.driveS * 1000));
  return {mode: 'arrive_by', arriveBy, leaveAt, latestLeaveAt, ...e};
}

// Leave at a time: when you'll get there. arriveAt is the typical arrival; the range runs from
// a good day to a slow one. Times are ms, whole minutes.
export function planArrive({departAt, routeS, forecast = false, personal = null}) {
  const e = estimateDrive({routeS, forecast, personal});
  return {mode: 'depart_at', departAt, arriveAt: ceilMin(departAt + e.driveS * 1000),
    earliestArriveAt: ceilMin(departAt + e.lowS * 1000), latestArriveAt: ceilMin(departAt + e.highS * 1000), ...e};
}

// Full arrive-by plan with real routes. routeFn: js/nav/provider.js route (or a stand-in);
// predict(when, routeS): your own trip estimate for that departure time (stats.predictTrip bound to
// your trips and the destination), or null. With traffic configured, asks the route for a forecast at
// the first-guess departure and plans from that; otherwise plans from the plain route time.
export async function leaveBy({arriveBy, origin, destination, stops = [], avoid = [], now = Date.now(), signal}, routeFn, predict = () => null) {
  const first = (await routeFn({origin, destination, stops, avoid, signal, alternatives: false})).routes[0];
  let routeS = first.durationS, forecast = false;
  const guess = arriveBy - first.durationS * 1000;
  if (first.trafficAware && guess - now >= LEAVE.minLeadS * 1000) {
    try {
      const set = await routeFn({origin, destination, stops, avoid, signal, alternatives: false, departAt: guess});
      if (set.departAt === guess) { routeS = set.routes[0].durationS; forecast = true; }
    } catch (e) { if (signal?.aborted || e.code === 'aborted') throw e; }
  }
  const plan = planLeave({arriveBy, routeS, forecast, personal: predict(new Date(guess), routeS)});
  return {...plan, late: plan.latestLeaveAt < floorMin(now), tight: plan.leaveAt < floorMin(now)};
}
