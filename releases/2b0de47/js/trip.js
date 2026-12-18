// Trip lifecycle: start -> feed fixes -> live numbers -> finished trip record.
// One session object feeds both the driving display and the saved trip.
import {createTracker} from './tracker.js';
import {thin} from './geo.js';

export function createSession({kind, route, dest, origin, clock, roundTrip = false}) {
  const wallStart = Date.now();
  const clockStart = clock();
  const tracker = createTracker(clockStart);
  return {
    kind, dest, origin, tracker,
    estimatedS: route.duration,
    plannedDistanceM: route.distance,
    wallStart, clockStart, clock,
    push: fix => tracker.push(fix),
    // live numbers; elapsedS is on the trip's clock (simulated for demo drives)
    live() { return {...tracker.summary(clock()), realElapsedS: (Date.now() - wallStart) / 1000}; },
    finish() {
      const sum = tracker.summary(clock());
      const demo = kind === 'demo';
      const tripS = sum.elapsedS;                   // real: clock time; demo: simulated time
      const d0 = new Date(wallStart);
      return {
        v: 2, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind,
        origin, dest: {name: dest.name, sub: dest.sub, lat: dest.lat, lon: dest.lon}, ...(roundTrip ? {roundTrip: true} : {}),
        departedAt: wallStart,
        arrivedAt: Date.now(),
        elapsedS: Math.round(demo ? (Date.now() - wallStart) / 1000 : tripS), // real time from departure to arrival
        simulatedS: demo ? Math.round(tripS) : null,                          // demo only: time the pretend car took
        movingS: Math.round(sum.movingS),
        estimatedS: Math.round(this.estimatedS),                                // route estimate when navigation began
        estimatedArrivalAt: demo ? null : wallStart + this.estimatedS * 1000,
        etaDiffS: Math.round(tripS - this.estimatedS),                          // + = took longer than estimated
        distanceM: Math.round(sum.distanceM),
        plannedDistanceM: Math.round(this.plannedDistanceM),
        avgSpeedMs: sum.avgSpeedMs,                                             // distance / trip time
        movingAvgMs: sum.movingAvgMs,                                           // distance / moving time
        maxSpeedMs: sum.maxSpeedMs,                                             // validated, sustained
        path: thin(tracker.path).map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]),
        quality: {samples: sum.samples, used: sum.used, rejected: sum.rejected},
        departHour: d0.getHours(), departDow: d0.getDay(),
      };
    },
  };
}
