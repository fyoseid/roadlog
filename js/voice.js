let on = true;
try { on = localStorage.getItem('roadlog.voice') !== 'off'; } catch (e) {}
export const voice = {
  get on() { return on; },
  set(v) { on = v; try { localStorage.setItem('roadlog.voice', v ? 'on' : 'off'); } catch (e) {} if (!v) this.stop(); },
  say(text) {
    if (!on || !text || !('speechSynthesis' in window)) return;
    try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; speechSynthesis.speak(u); } catch (e) {}
  },
  stop() { try { speechSynthesis.cancel(); } catch (e) {} },
};
