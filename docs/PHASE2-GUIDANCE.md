# Phase 2: Turn-by-turn guidance module

Status: Phase 2 engine and app integration are released on `main` (Dec 16, approved by the product owner). The audit's departure-prompt blocker is fixed: `js/voice.js` protects the start prompt, and the first turn cue plays right after it (`tests/voice.test.js`).

## Ownership boundary

- ChatGPT owns `js/nav/guidance.js` and `tests/nav-guidance.test.js`.
- Claude owns app lifecycle, voice output, HUD/UI, and instruction wording in `js/routing.js`.
- The guidance module is pure: no DOM, speech synthesis, timers, network, map access, or app side effects.
- The app remains the only place that decides when to speak, render, cancel, or suppress queued output.

## API

```js
const guidance = createGuidance(config);
const result = guidance.update(navState, {speedMps: currentSpeedMps});
guidance.reset();
```

Default thresholds:
- `advanceM: 800` — early heads-up.
- `prepareM: 300` — prepare for the maneuver.
- `nowM: 60` — immediate maneuver cue.

Thresholds must satisfy `advanceM >= prepareM >= nowM >= 0`.

By default, passing `context.speedMps` enables adaptive lead distances. The app should supply the latest reliable instantaneous GPS fix speed (`fix.speed`) when finite and non-negative; a filtered trip/session speed is a fallback only when the fix speed is unavailable. This avoids smoothing lag during abrupt speed changes:
- Advance: speed × 35 seconds, clamped to 400–1400m.
- Prepare: speed × 12 seconds, clamped to 150–500m.
- Immediate: speed × 2.5 seconds, clamped to 35–100m.

This gives highway drivers earlier warnings while keeping city cues closer. If speed is unavailable or zero, the configured fixed thresholds apply (800/300/60m by default). Pass `{adaptive:false}` to use the fixed configured thresholds. The active thresholds are included in every result as `result.thresholds` for UI/debugging.

`update()` returns:
```js
{
  stepIndex: number,
  step: Step | null,
  distanceM: number | null,
  phase: 'unavailable' | 'distant' | 'advance' | 'prepare' | 'imminent' | 'approach',
  cue: null | {
    id: string,                 // stable within this guidance instance
    stepIndex: number,
    stage: 'advance' | 'prepare' | 'now' | 'arrive',
    step: Step,
    distanceM: number
  }
}
```

A cue is emitted at most once per stage per maneuver. When one GPS update skips multiple thresholds, only the most urgent reached cue is emitted and the earlier thresholds are marked consumed; the app must not enqueue stale lower-priority announcements afterward.

## Input reliability rules

- Guidance is paused unless `navState.gps === 'ok'`.
- Guidance is paused when `navState.routeState` is `uncertain` or `off_route`.
- A paused update does not consume the pending cue.
- Malformed coordinates and out-of-order timestamped fixes downgrade GPS to `weak`; the last accepted position may remain available for display, but guidance pauses until a fresh valid fix arrives. The GPS-loss watchdog still expires from the last accepted fix.
- `depart` steps are not announced by this scheduler; the app may provide a separate start-of-route prompt.
- Arrival cue is emitted once when the upcoming step is `arrive` and is within `nowM`. This is a guidance announcement, not trip completion. The navigator's `arrived` signal requires a fresh reliable fix, remaining route distance within `NAV.arriveRadiusM`, and GPS distance to the route geometry endpoint within the same radius. The app adds a separate confirmation gate: two consecutive fixes must also be within `ARRIVE_CONFIRM_M` (currently 75m) of the route endpoint or within `NAV.arriveRadiusM` of the destination pin. Both layers must pass before the trip ends. Keep these policies documented together when either threshold changes.

## Intended app integration

The app should call `guidance.update(navState, {speedMps})` after each navigation progress update, using the latest reliable instantaneous GPS fix speed (`fix.speed`) when finite and non-negative. Filtered trip/session speed is a fallback only when fix speed is unavailable; otherwise omit speed and use fixed thresholds. If `result.cue` is non-null, it can combine:
- the stage-specific phrase,
- `routing.js`'s existing `stepText(result.cue.step, destinationName)`,
- `routing.js`'s existing `spokenDist(result.cue.distanceM)`.

The app should speak the returned cue immediately or discard it; do not queue a series of cues that may become stale as GPS updates arrive. On reroute, route replacement, navigation stop, or trip cancellation, call `guidance.reset()` or create a fresh guidance instance.

## Integration status and remaining scope

The app calls the guidance scheduler and instruction model through Claude's `js/speech.js` integration. The app owns speech wording, interruption/cancellation, HUD rendering, reroute lifecycle, and trip completion. The app passes `fix.speed` (finite, non-negative) as `speedMps`, falling back to the trip's filtered speed. The immediate-GPS-start scenario is covered by `tests/voice.test.js`, `tests/speech.test.js` and the browser checks.

Still outside the current Phase 2 completion claim:
- Native/background audio and iOS voice reliability.
- Lane-level guidance and richer highway/intersection context.
- Traffic-aware routing unless the selected provider explicitly supports it.


## Maneuver presentation model

`js/nav/instruction.js` exports `buildInstructionModel(navState, guidanceResult)`. It is a pure, unit-neutral view model for the HUD; it does not generate phrases or convert metres into localized spoken/display text.

The result contains:
- `availability`: `ready`, `arrived`, `gps_lost`, `gps_weak`, `checking_route`, `off_route`, or `unavailable`.
- `current`: current upcoming `Step`, distance to it in metres, scheduler phase, and a cue stage only when the cue matches this maneuver.
- `following`: next `Step` and its distance from the current position, calculated from the two step offsets. It is `null` when there is no next step; distance is `null` if offsets are missing or inconsistent.
- `remainingM`, `remainingS`, and `etaMs`, normalized to `null` when invalid.
- `gps`, `routeState`, `reliable`, and `arrived` for app-level rendering decisions.

Weak/lost GPS and uncertain/off-route states do not discard useful maneuver data; they change `availability` and `reliable` so the HUD can show stale/uncertain context without pretending guidance is reliable. The app still owns wording via `routing.js`, units/localization, rendering, and speech.
