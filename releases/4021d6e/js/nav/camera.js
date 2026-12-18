// Driving camera rule (Claude, navigation engine, roadmap step 3). Pure logic: no map, no DOM.
// Picks zoom, map heading and tilt from speed and the distance to the next turn, so the map shows more
// road at speed and closes in on a turn. The web map and the iPhone app (ios/RoadlogKit Camera.swift)
// draw what this returns; the recorded test drives check both engines give identical numbers.
//
// zoom: web-map zoom level (17 ≈ city block, 14 ≈ a few miles of highway)
// bearing: degrees clockwise from north the map should face (heading-up); held steady when stopped
// pitch: degrees of 3D tilt (0 = flat)
const finite = Number.isFinite;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const CAMERA = Object.freeze({
  slowMs: 8,          // ~18 mph and slower: closest zoom
  fastMs: 32,         // ~72 mph and faster: widest zoom
  nearZoom: 17, farZoom: 14,
  turnZoom: 17.5,     // zoom at a turn
  turnNearM: 150,     // fully zoomed in this close to a turn (at least)
  turnLeadS: 12,      // ...or this many seconds before it at speed
  headingMinMs: 2,    // below this the phone's heading is noise: keep the last one
  zoomRate: 0.5,      // most zoom change per second, so it never jumps
  pitchDrive: 45, pitchFast: 30, pitchTurn: 55,
});
// Maneuvers that don't need a close-up.
const QUIET = new Set(['depart', 'continue', 'arrive']);

// Target view with no smoothing: the rule itself.
export function cameraTarget({speedMps, toManeuverM, stepType, modifier} = {}, c = CAMERA) {
  const v = finite(speedMps) && speedMps > 0 ? speedMps : 0;
  const t = clamp((v - c.slowMs) / (c.fastMs - c.slowMs), 0, 1);
  let zoom = c.nearZoom + (c.farZoom - c.nearZoom) * t;
  let pitch = c.pitchDrive + (c.pitchFast - c.pitchDrive) * t;
  const turn = !QUIET.has(stepType) || (stepType === 'continue' && /left|right|uturn/.test(modifier || ''));
  if (turn && finite(toManeuverM) && toManeuverM >= 0) {
    const near = Math.max(c.turnNearM, v * c.turnLeadS);
    const far = near * 2.5;
    // 1 at the turn and within `near`, falling to 0 at `far`
    const k = toManeuverM <= near ? 1 : toManeuverM >= far ? 0 : (far - toManeuverM) / (far - near);
    zoom += (c.turnZoom - zoom) * k;
    pitch += (c.pitchTurn - pitch) * k;
  }
  return {zoom, pitch};
}

export function createCamera(c = CAMERA) {
  let zoom = null, bearing = null, lastT = null;
  return {
    // nav: {speedMps, heading, toManeuverM, stepType, modifier, routeBearing, t (ms)}
    update(nav = {}) {
      const target = cameraTarget(nav, c);
      const t = finite(nav.t) ? nav.t : lastT;
      const dt = lastT != null && t != null ? clamp((t - lastT) / 1000, 0, 5) : null;
      if (zoom == null || dt == null) zoom = target.zoom;
      else zoom += clamp(target.zoom - zoom, -c.zoomRate * dt, c.zoomRate * dt);
      const moving = finite(nav.speedMps) && nav.speedMps >= c.headingMinMs;
      if (moving && finite(nav.heading)) bearing = ((nav.heading % 360) + 360) % 360;
      else if (bearing == null && finite(nav.routeBearing)) bearing = ((nav.routeBearing % 360) + 360) % 360;
      if (t != null) lastT = t;
      return {zoom: Math.round(zoom * 1000) / 1000, bearing: bearing == null ? 0 : Math.round(bearing * 10) / 10, pitch: Math.round(target.pitch * 10) / 10};
    },
    reset() { zoom = null; bearing = null; lastT = null; },
  };
}
