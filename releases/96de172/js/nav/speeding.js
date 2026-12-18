// Over-the-limit indicator (Claude, navigation engine). Pure logic: no DOM, no sound.
// The speed-limit sign turns red only when the driver is clearly over a known mapped limit for a few
// seconds, and returns to normal once back near the limit (hysteresis, so it doesn't flicker).
// Unknown limit, bad GPS or no speed: never "over".
const MS_TO_MPH = 2.236936;
export function createSpeedWatch({overMph = 5, clearMph = 2, holdMs = 3000} = {}) {
  let over = false, since = null;
  return {
    update({speedMs, limitMph, gpsOk = true, t = Date.now()} = {}) {
      if (!gpsOk || !Number.isFinite(speedMs) || speedMs < 0 || !Number.isFinite(limitMph) || limitMph <= 0) { over = false; since = null; return {over, byMph: null}; }
      const mph = speedMs * MS_TO_MPH, by = mph - limitMph;
      if (over) { if (by <= clearMph) { over = false; since = null; } }
      else if (by >= overMph) { since ??= t; if (t - since >= holdMs) over = true; }
      else since = null;
      return {over, byMph: over ? Math.round(by) : null};
    },
    reset() { over = false; since = null; },
  };
}
