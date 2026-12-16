// Pure turn-by-turn cue scheduler. No speech, DOM, timers, or navigation side effects.
// The app owns converting cue.step into wording (routing.js) and speaking it.
const finite = Number.isFinite;

function threshold(value, fallback) {
  return finite(value) && value >= 0 ? value : fallback;
}

export function createGuidance(config = {}) {
  const advanceM = threshold(config.advanceM, 800);
  const prepareM = threshold(config.prepareM, 300);
  const nowM = threshold(config.nowM, 60);
  if (!(advanceM >= prepareM && prepareM >= nowM))
    throw new RangeError('guidance thresholds must satisfy advanceM >= prepareM >= nowM');

  let currentKey = null;
  let announced = new Set();

  function reset() {
    currentKey = null;
    announced = new Set();
  }

  function update(navState) {
    const step = navState?.step || null;
    const stepIndex = Number.isInteger(navState?.stepIndex) ? navState.stepIndex : -1;
    const distanceM = finite(navState?.toManeuverM)
      ? Math.max(0, navState.toManeuverM) : null;
    const key = step ? `${stepIndex}:${step.type || ''}:${step.atM ?? step.at ?? ''}` : null;

    if (key !== currentKey) {
      currentKey = key;
      announced = new Set();
    }

    let phase = 'unavailable';
    if (step && distanceM != null) {
      if (step.type === 'arrive') phase = distanceM <= nowM ? 'imminent' : 'approach';
      else if (distanceM <= nowM) phase = 'imminent';
      else if (distanceM <= prepareM) phase = 'prepare';
      else if (distanceM <= advanceM) phase = 'advance';
      else phase = 'distant';
    }

    // Do not consume a cue while GPS is unreliable or the route match is uncertain.
    const reliable = navState?.gps === 'ok' &&
      (navState?.routeState == null || navState.routeState === 'on_route');
    if (!step || distanceM == null || !reliable || step.type === 'depart') {
      return {stepIndex, step, distanceM, phase, cue: null};
    }

    const reached = step.type === 'arrive'
      ? (distanceM <= nowM && !announced.has('arrive') ? ['arrive'] : [])
      : [
          ...(distanceM <= advanceM && !announced.has('advance') ? ['advance'] : []),
          ...(distanceM <= prepareM && !announced.has('prepare') ? ['prepare'] : []),
          ...(distanceM <= nowM && !announced.has('now') ? ['now'] : []),
        ];

    if (!reached.length) return {stepIndex, step, distanceM, phase, cue: null};

    // If a GPS update skips multiple thresholds, emit only the most urgent cue
    // and mark earlier thresholds consumed so stale announcements are not queued.
    for (const stage of reached) announced.add(stage);
    const stage = reached[reached.length - 1];
    return {
      stepIndex, step, distanceM, phase,
      cue: {id: `${key}:${stage}`, stepIndex, stage, step, distanceM},
    };
  }

  return {update, reset};
}
