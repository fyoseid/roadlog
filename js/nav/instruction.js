// Pure display model for the navigation HUD. No wording, DOM, speech, or side effects.
const finite = Number.isFinite;

function stepDistance(step) {
  if (finite(step?.atM)) return step.atM;
  if (finite(step?.at)) return step.at;
  return null;
}

function validDistance(value) {
  return finite(value) && value >= 0 ? value : null;
}

/**
 * Build a presentation-ready, unit-neutral snapshot from Phase 1 progress and
 * Phase 2 guidance output. The app remains responsible for wording and units.
 */
export function buildInstructionModel(navState, guidanceResult = null) {
  const state = navState || {};
  const step = state.step || null;
  const nextStep = state.nextStep || null;
  const toManeuverM = validDistance(state.toManeuverM);
  const remainingM = validDistance(state.remainingM);
  const stepAt = stepDistance(step);
  const nextAt = stepDistance(nextStep);

  let followingDistanceM = null;
  if (toManeuverM != null && stepAt != null && nextAt != null && nextAt >= stepAt) {
    followingDistanceM = toManeuverM + (nextAt - stepAt);
  }

  const gps = ['ok', 'weak', 'lost'].includes(state.gps) ? state.gps : 'unknown';
  const routeState = ['on_route', 'uncertain', 'off_route'].includes(state.routeState)
    ? state.routeState : 'unknown';
  const arrived = state.arrived === true;
  const reliable = gps === 'ok' && (routeState === 'on_route' || routeState === 'unknown');

  let availability = 'ready';
  if (arrived) availability = 'arrived';
  else if (gps === 'lost') availability = 'gps_lost';
  else if (gps === 'weak' || gps === 'unknown') availability = 'gps_weak';
  else if (routeState === 'off_route') availability = 'off_route';
  else if (routeState === 'uncertain') availability = 'checking_route';
  else if (!step || toManeuverM == null) availability = 'unavailable';

  const cue = guidanceResult?.cue || null;
  const cueMatchesStep = !!cue && !!step &&
    cue.stepIndex === state.stepIndex &&
    (cue.step === step || (
      cue.step?.index === step.index &&
      cue.step?.type === step.type &&
      stepDistance(cue.step) === stepAt
    ));

  return {
    availability,
    gps,
    routeState,
    reliable,
    arrived,
    current: step ? {
      step,
      distanceM: toManeuverM,
      phase: guidanceResult?.phase || 'unavailable',
      cueStage: cueMatchesStep ? cue.stage : null,
    } : null,
    following: nextStep ? {
      step: nextStep,
      distanceM: followingDistanceM,
    } : null,
    remainingM,
    remainingS: validDistance(state.remainingS),
    etaMs: finite(state.etaMs) ? state.etaMs : null,
  };
}
