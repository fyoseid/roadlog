export const M_PER_MI = 1609.344;
export const MS_TO_MPH = 2.236936;

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const mph = ms => (ms == null || isNaN(ms)) ? '–' : String(Math.round(ms * MS_TO_MPH));

export function dist(m, precise) {
  if (m == null || isNaN(m)) return '–';
  const mi = m / M_PER_MI;
  if (precise && mi < 0.1) return Math.max(50, Math.round(m * 3.28084 / 50) * 50) + ' ft';
  if (mi < 10) return mi.toFixed(1) + ' mi';
  return Math.round(mi) + ' mi';
}

// "24 min", "1 hr 5 min"; seconds shown under 2 minutes when exact is set
export function dur(s, exact) {
  if (s == null || isNaN(s)) return '–';
  if (exact && s < 600) { s = Math.round(s); const m = Math.floor(s / 60), x = s % 60; return m ? `${m} min${x ? ' ' + x + ' sec' : ''}` : x + ' sec'; }
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return h + ' hr' + (r ? ' ' + r + ' min' : '');
}

// stopwatch style: 9:40, 1:02:05
export function clock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}

export const time = ms => new Date(ms).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
export function date(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString([], {month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'});
}

// "+2 min later than estimated" style difference; positive = slower than reference
export function diffWords(deltaS, ref = 'estimated') {
  if (deltaS == null || isNaN(deltaS)) return '';
  if (Math.abs(deltaS) < 30) return `right on the ${ref} time`;
  return `${dur(Math.abs(deltaS), true)} ${deltaS > 0 ? 'longer' : 'shorter'} than ${ref}`;
}
