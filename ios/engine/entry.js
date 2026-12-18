// Roadlog engine for the native iPhone app (Phase 4). Bundled by scripts/build-engine.mjs into
// ios/RoadlogKit/Sources/RoadlogKit/Resources/roadlog-engine.js as the global `RoadlogEngine`. Same modules as the web app,
// so the npm test suite defines the behaviour the iPhone app gets.
import './shims.js';
import {NAV, SERVICES} from '../../js/config.js';
import * as routing from '../../js/routing.js';
import {createNavigator} from '../../js/nav/progress.js';
import {createGuidance} from '../../js/nav/guidance.js';
import {createSpeedWatch} from '../../js/nav/speeding.js';
import {createGapEstimator} from '../../js/nav/gap.js';
import {routeLimitAt} from '../../js/nav/provider.js';
import {createRerouteGate, rerouteDecision, remainingStops} from '../../js/reroute.js';
import {createTracker} from '../../js/tracker.js';
import * as stats from '../../js/stats.js';
import {createReports, reportsAhead, REPORT_TYPES, ageText} from '../../js/reports.js';
import {createCamera} from '../../js/nav/camera.js';
import {createGlide} from '../../js/nav/glide.js';
import {bearing} from '../../js/geo.js';
import * as along from '../../js/nav/along.js';
import * as leaveby from '../../js/nav/leaveby.js';

export const version = 1;
export {NAV, SERVICES, routing, createNavigator, createGuidance, createSpeedWatch, createGapEstimator, routeLimitAt,
  createRerouteGate, rerouteDecision, remainingStops, createTracker, stats, createReports, reportsAhead, REPORT_TYPES, ageText, along, leaveby};

// ---- A small, JSON-in/JSON-out session API so Swift never has to hold JS objects ----
// One drive at a time. Swift calls these with plain values and gets plain JSON-safe values back.
let drive = null;
const slim = r => r && ({distanceM: r.distanceM, durationS: r.durationS, summary: r.summary, provider: r.provider, trafficAware: !!r.trafficAware,
  geometry: r.geometry, stops: r.stops || [], labels: r.labels || [], roundTrip: !!r.roundTrip,
  steps: (r.steps || []).map(s => ({type: s.type, modifier: s.modifier, name: s.name, atM: s.atM, lanes: s.lanes || null, text: routing.stepText(s)}))});

// Plan routes. Returns a promise of {routes:[slim...]} and keeps the full set for startDrive.
let lastSet = null;
export async function planRoutes(from, to, opts = {}) {
  const set = opts.roundTrip
    ? await routing.planRoutes(routing.roundTripPlan({origin: from, destination: to, stops: opts.stops || []}), {alternatives: true, avoid: opts.avoid || []})
    : routing.labelRoutes(await routing.routes(from, to, {alternatives: true, stops: opts.stops || [], avoid: opts.avoid || [], heading: opts.heading}));
  lastSet = set;
  return {routes: set.routes.map(slim)};
}

export function startDrive(routeIndex = 0, destName = '') {
  const route = lastSet?.routes?.[routeIndex];
  if (!route) throw new Error('No planned route');
  drive = {route, destName, nav: createNavigator(route, NAV), guide: createGuidance(), speed: createSpeedWatch(), gap: createGapEstimator(), tracker: createTracker(Date.now()), reports: createReports(), alerted: new Set(), camera: createCamera(), glide: createGlide()};
  drive.glide.setRoute(route);
  return slim(route);
}

// Feed one GPS fix {lat, lon, acc, speed, heading, t}. Returns what the screen and voice need.
export function update(fix) {
  if (!drive) return null;
  const now = Number.isFinite(fix?.t) ? fix.t : Date.now();
  drive.tracker.push(fix);
  const st = drive.nav.update(fix, now);
  const g = drive.guide.update(st, {speedMps: fix?.speed});
  const cues = (g?.cues || (g?.cue ? [g.cue] : [])).map(c => routing.cueText(c, drive.destName)).filter(Boolean);
  drive.last = st;
  const limit = Number.isFinite(st.alongM) ? routeLimitAt(drive.nav.route, st.alongM) : null;
  const over = drive.speed.update({speedMs: fix?.speed, limitMph: limit, gpsOk: st.gps === 'ok', t: now}).over;
  const alerts = [];
  if (st.gps === 'ok' && Number.isFinite(st.alongM)) for (const {report, aheadM} of reportsAhead(drive.nav.route, st.alongM, drive.reports.active(), {maxM: 800})) {
    if (drive.alerted.has(report.id)) continue; drive.alerted.add(report.id);
    alerts.push({type: report.type, label: REPORT_TYPES[report.type].label, aheadM: Math.round(aheadM)}); break;
  }
  drive.glide.fix({lat: fix?.lat, lon: fix?.lon, speedMps: fix?.speed, t: now, alongM: st.gps === 'ok' && st.routeState === 'on_route' ? st.alongM : null});
  const g0 = drive.nav.route.geometry, si = Math.min(Math.max(0, st.segIndex ?? 0), g0.length - 2);
  const camera = drive.camera.update({speedMps: fix?.speed, heading: fix?.heading, toManeuverM: st.toManeuverM, stepType: st.step?.type, modifier: st.step?.modifier,
    routeBearing: bearing(g0[si], g0[si + 1]), t: now});
  return {camera, state: {gps: st.gps, routeState: st.routeState, alongM: st.alongM, remainingM: st.remainingM, remainingS: st.remainingS, arrived: !!st.arrived, reroute: !!st.reroute, stopsPassed: st.stopsPassed ?? 0,
      stepIndex: st.stepIndex, toManeuverM: st.toManeuverM, step: st.step ? {type: st.step.type, modifier: st.step.modifier, name: st.step.name, lanes: st.step.lanes || null, text: routing.stepText(st.step, drive.destName)} : null, etaMs: st.etaMs, snapped: st.snapped || null},
    say: cues, limitMph: limit ?? null, over: !!over, alerts, summary: drive.tracker.summary(now)};
}

export async function reroute(from, heading) {
  if (!drive) return null;
  const stops = remainingStops(drive.route, drive.last ?? {});
  const set = await routing.rerouteRoutes(from, drive.route.geometry.at(-1), {heading, stops, avoid: drive.route.avoidRequested || []});
  const r = set.routes[0]; drive.route = r; drive.nav.setRoute(r); drive.guide.reset?.(); drive.glide.setRoute(drive.nav.route);
  return slim(r);
}
// Where to draw the car at time t (ms), moving smoothly between fixes: {lat, lon, alongM} or null.
export function carAt(t) { return drive ? drive.glide.at(t) : null; }
export function endDrive() { const d = drive; drive = null; return d ? d.tracker.summary(Date.now()) : null; }
export function addReport(type, lat, lon, heading = null) { return createReports().add({type, lat, lon, heading}); }
export function activeReports() { return createReports().active(); }

// ---- Search along the route and the leave-by planner (build-order steps 6 and 7) ----
// On the planned route routeIndex, with the car fromM along it.
const plannedRoute = i => lastSet?.routes?.[i] || null;
export function corridorAhead(routeIndex, fromM, opts = {}) { const r = plannedRoute(routeIndex); return r ? along.corridor(r, fromM, opts) : []; }
export function placesAlongRoute(routeIndex, places, fromM, opts = {}) { const r = plannedRoute(routeIndex); return r ? along.placesAlong(r, places, fromM, opts) : []; }
export function stopsWithPlace(routeIndex, fromM, place) { const r = plannedRoute(routeIndex); return r ? along.stopsWithPlace(r, fromM, place) : null; }
export function planLeave(o) { return leaveby.planLeave(o); }
export function planArrive(o) { return leaveby.planArrive(o); }
