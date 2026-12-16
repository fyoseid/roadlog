// Turns the guidance engine's cues into speech (Claude, app layer). No scheduling of its own:
// js/nav/guidance.js decides WHEN a cue is due; this decides only whether it may be spoken now,
// words it, and makes sure nothing stale is left playing. Speaks immediately or not at all (no queue).
import {createGuidance} from './nav/guidance.js';
import {buildInstructionModel} from './nav/instruction.js';
import {cueText} from './routing.js';

export function createSpokenGuidance({voice, config, guidance = createGuidance(config)}) {
  let cueOut = false;   // a cue of ours may still be playing (only those are ours to cut off)
  return {
    // call after every navigator update; returns the HUD model and what (if anything) was said.
    // fresh: false for watchdog ticks with no new GPS fix: the HUD model is refreshed, but no cue
    // is scheduled from a position that hasn't changed.
    update(navState, {speedMps, destName, fresh = true} = {}) {
      const g = fresh ? guidance.update(navState, {speedMps}) : null;
      const model = buildInstructionModel(navState, g);
      if (!model.reliable && cueOut) { (voice.drop || voice.stop).call(voice); cueOut = false; }   // cut off a cue that is no longer trustworthy

      let said = null;
      if (g?.cue && model.reliable && model.current?.cueStage) { said = cueText(g.cue, destName); voice.say(said); cueOut = true; }
      return {model, said};
    },
    // new route, reroute, stop or cancel: forget pending cues and silence anything mid-sentence
    reset() { guidance.reset(); voice.stop(); cueOut = false; },
  };
}
