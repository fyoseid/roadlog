# Phase 2: Turn-by-turn guidance module

Status: implementation in progress. This document describes the first isolated engine module; it does not authorize app integration or merging into Phase 1.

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

By default, passing `context.speedMps` enables adaptive lead distances:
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
- Arrival cue is emitted once when the upcoming step is `arrive` and is within `nowM`. The app must still respect Phase 1's arrival confirmation and end-trip logic.

## Intended app integration

The app should call `guidance.update(navState, {speedMps})` after each navigation progress update, using the latest reliable GPS speed when available. If `result.cue` is non-null, it can combine:
- the stage-specific phrase,
- `routing.js`'s existing `stepText(result.cue.step, destinationName)`,
- `routing.js`'s existing `spokenDist(result.cue.distanceM)`.

The app should speak the returned cue immediately or discard it; do not queue a series of cues that may become stale as GPS updates arrive. On reroute, route replacement, navigation stop, or trip cancellation, call `guidance.reset()` or create a fresh guidance instance.

## Not yet implemented

- App/voice integration and platform speech behavior.
- Voice queue cancellation and interruption policy.
- Dynamic thresholds based on speed and road context.
- Maneuver countdown display and lane/highway-specific guidance.
- Background audio and native iOS voice reliability.

These remain separate tasks; this module does not claim that voice guidance is already active in the app.


## Maneuver presentation model

`js/nav/instruction.js` exports `buildInstructionModel(navState, guidanceResult)`. It is a pure, unit-neutral view model for the HUD; it does not generate phrases or convert metres into localized spoken/display text.

The result contains:
- `availability`: `ready`, `arrived`, `gps_lost`, `gps_weak`, `checking_route`, `off_route`, or `unavailable`.
- `current`: current upcoming `Step`, distance to it in metres, scheduler phase, and a cue stage only when the cue matches this maneuver.
- `following`: next `Step` and its distance from the current position, calculated from the two step offsets. It is `null` when there is no next step; distance is `null` if offsets are missing or inconsistent.
- `remainingM`, `remainingS`, and `etaMs`, normalized to `null` when invalid.
- `gps`, `routeState`, `reliable`, and `arrived` for app-level rendering decisions.

Weak/lost GPS and uncertain/off-route states do not discard useful maneuver data; they change `availability` and `reliable` so the HUD can show stale/uncertain context without pretending guidance is reliable. The app still owns wording via `routing.js`, units/localization, rendering, and speech.
