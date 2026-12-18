// Short GPS gaps (tunnels, underpasses, urban canyons). Claude, navigation engine. Pure logic.
// While GPS is missing for up to maxS seconds, estimate how far the car has moved along the route at its
// last good speed, so the banner countdown and the car marker keep moving instead of freezing.
// Never runs past the next maneuver (the driver may have turned) and never claims more than it knows:
// every estimate is marked approximate and expires after maxS.
export function createGapEstimator({maxS = 45, minSpeedMs = 3, stopBeforeManeuverM = 30} = {}) {
  let last = null;
  return {
    // after each reliable on-route fix
    note(state, speedMs, t) {
      if (state?.gps !== 'ok' || state.routeState !== 'on_route' || !Number.isFinite(state.alongM) || !Number.isFinite(t)) { last = null; return; }
      const maneuverAt = Number.isFinite(state.toManeuverM) ? state.alongM + state.toManeuverM : Infinity;
      last = {alongM: state.alongM, speedMs: Number.isFinite(speedMs) ? speedMs : 0, t, maneuverAt};
    },
    // {alongM, toManeuverM, ageS} or null when there is nothing safe to show
    estimate(now) {
      if (!last || !(last.speedMs >= minSpeedMs)) return null;
      const ageS = (now - last.t) / 1000;
      if (!(ageS > 0) || ageS > maxS) return null;
      const limit = Math.max(last.alongM, last.maneuverAt - stopBeforeManeuverM);
      const alongM = Math.min(last.alongM + last.speedMs * ageS, limit);
      return {alongM, toManeuverM: Number.isFinite(last.maneuverAt) ? Math.max(0, last.maneuverAt - alongM) : null, ageS};
    },
    reset() { last = null; },
  };
}
