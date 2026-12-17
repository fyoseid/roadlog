// A careful reader for OpenStreetMap opening_hours. It understands the common forms
// ("24/7", "Mo-Fr 07:00-22:00; Sa,Su 08:00-20:00", "Su off", overnight "18:00-02:00").
// Anything else (holidays, months, sunrise...) returns null, so the app shows no status
// rather than a wrong one.
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

export function parseHours(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim();
  if (s === '24/7') return {always: true};
  const week = Array.from({length: 7}, () => null); // null = not mentioned
  for (let rule of s.split(';').map(r => r.trim()).filter(Boolean)) {
    if (/^PH\b/.test(rule)) continue;                  // public-holiday exceptions are skipped
    const m = rule.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?(?:,(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)*)?\s*(.*)$/);
    if (!m) return null;
    let days = [0, 1, 2, 3, 4, 5, 6];
    if (m[1]) {
      days = [];
      for (const part of m[1].split(',')) {
        const [a, b] = part.split('-').map(d => DAYS.indexOf(d));
        if (b == null || isNaN(b)) days.push(a); else for (let i = a; ; i = (i + 1) % 7) { days.push(i); if (i === b) break; }
      }
    }
    const rest = m[2].trim();
    if (!m[1] && !rest) return null;
    let ranges;
    if (/^(off|closed)$/i.test(rest)) ranges = [];
    else if (rest === '' || rest === '00:00-24:00') ranges = [[0, 1440]];
    else {
      ranges = [];
      for (const r of rest.split(',')) {
        const t = r.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})\+?$/);
        if (!t) return null;
        const a = +t[1] * 60 + +t[2]; let b = +t[3] * 60 + +t[4];
        if (b === 0) b = 1440;                          // "11:00-00:00" means until midnight
        if (a > 1440 || b > 1680) return null;
        ranges.push([a, b]);
      }
    }
    for (const d of days) week[d] = ranges;
  }
  if (week.every(w => w === null)) return null;
  // build per-day open intervals, moving overnight parts to the next day
  const open = Array.from({length: 7}, () => []);
  week.forEach((ranges, d) => {
    for (const [a, b] of ranges || []) {
      if (b > a && b <= 1440) open[d].push([a, b]);
      else { open[d].push([a, 1440]); const e = b > 1440 ? b - 1440 : b; if (e > 0) open[(d + 1) % 7].push([0, e]); }
    }
  });
  open.forEach(o => o.sort((x, y) => x[0] - y[0]));
  return {open};
}

const dayIdx = date => (date.getDay() + 6) % 7; // Monday = 0

// {open: bool, text: "Open · closes 9 PM"} or null
export function hoursStatus(parsed, now = new Date()) {
  if (!parsed) return null;
  if (parsed.always) return {open: true, text: 'Open 24 hours'};
  const o = parsed.open;
  if (o.every(d => d.length === 1 && d[0][0] === 0 && d[0][1] === 1440)) return {open: true, text: 'Open 24 hours'};
  const d = dayIdx(now), min = now.getHours() * 60 + now.getMinutes();
  const fmt = (dayOff, m) => {
    const t = new Date(now); t.setDate(t.getDate() + dayOff); t.setHours(0, m, 0, 0);
    const time = t.toLocaleTimeString([], {hour: 'numeric', minute: m % 60 ? '2-digit' : undefined});
    return dayOff === 0 ? time : dayOff === 1 ? 'tomorrow ' + time : t.toLocaleDateString([], {weekday: 'short'}) + ' ' + time;
  };
  const cur = o[d].find(([a, b]) => min >= a && min < b);
  if (cur) {
    // follow the opening across midnight
    let end = cur[1], off = 0;
    while (end === 1440 && off < 7) { const nx = o[(d + off + 1) % 7].find(([a]) => a === 0); if (!nx) break; off++; end = nx[1]; }
    if (off >= 7) return {open: true, text: 'Open 24 hours'};
    return {open: true, text: `Open · closes ${fmt(off, end % 1440)}`};
  }
  for (let off = 0; off < 8; off++) {
    const next = o[(d + off) % 7].find(([a]) => off > 0 || a > min);
    if (next) return {open: false, text: `Closed · opens ${fmt(off, next[0])}`};
  }
  return {open: false, text: 'Closed'};
}
