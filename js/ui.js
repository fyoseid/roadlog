// HTML for each panel. Every value from outside (place names) goes through esc().
import * as f from './format.js';
import {tripDuration} from './store.js';
import {stepText} from './routing.js';

const X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const closeBtn = '<button class="iconbtn" data-act="close" aria-label="Close">' + X + '</button>';
const stat = (label, value) => `<div><span>${label}</span><strong class="num">${value}</strong></div>`;
const demoChip = '<span class="chip">Demo drive</span>';

// ---- turn arrows ----
const ANG = {'sharp left': -135, 'left': -90, 'slight left': -40, 'straight': 0, 'slight right': 40, 'right': 90, 'sharp right': 135};
export function arrowSvg(s) {
  const st = 'stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  if (!s || s.type === 'arrive') return `<circle cx="24" cy="19" r="9" ${st}/><path d="M24 28v14" ${st}/>`;
  if (s.mod === 'uturn') return `<path d="M30 42V18a8 8 0 0 0-16 0v10" ${st}/><path d="M8 23l6 6 6-6" ${st}/>`;
  if (/roundabout|rotary/.test(s.type)) return `<circle cx="24" cy="22" r="8" ${st}/><path d="M24 44V30M30 16l7-7M31 9h6v6" ${st}/>`;
  const a = s.type === 'depart' ? 0 : (ANG[s.mod] ?? 0);
  return `<g transform="rotate(${a} 24 26)"><path d="M24 43V10M13 21 24 10l11 11" ${st}/></g>`;
}

// ---- destination preview: current route estimate, then personal history ----
export function preview({dest, route, startReal, gpsNote, hist, pattern, demoHere, error}) {
  let top;
  if (error) top = `<p class="muted" style="margin-top:12px">${f.esc(error)}</p><div class="btns"><button class="ghost" data-act="retry">Try again</button></div>`;
  else if (!route) top = '<div class="big" style="margin-top:12px"><span class="t num" style="color:#a7b1af">…</span><span class="e">Finding the best route</span></div>';
  else top = `<h3 style="margin-top:14px">This route now</h3>
    <div class="big"><span class="t num">${f.dur(route.duration)}</span><span class="d num">${f.dist(route.distance)}</span><span class="e">Arrive ${f.time(Date.now() + route.duration * 1000)}</span></div>
    ${route.summary ? `<div class="via">via ${f.esc(route.summary)}</div>` : ''}`;

  let mem;
  if (!hist) mem = `<div class="block"><h3>Your history here</h3><p class="muted">First time here. Finish this drive and Roadlog will remember it, so next time you can compare.</p>${demoHere ? `<p class="fine">${demoHere} demo drive${demoHere > 1 ? 's' : ''} here, not counted.</p>` : ''}</div>`;
  else {
    let cmp = '';
    if (route) {
      const d = route.duration - hist.avgS;
      cmp = Math.abs(d) < 60 ? `<div class="callout">Today's estimate is about your usual ${f.dur(hist.avgS)}.</div>`
        : `<div class="callout ${d < 0 ? 'good' : 'bad'}">Today's estimate is ${f.dur(Math.abs(d))} ${d < 0 ? 'shorter' : 'longer'} than your average.</div>`;
    }
    const pat = pattern ? `<p class="fine">${pattern.weekend ? 'Weekend' : 'Weekday'} ${pattern.part} trips here average ${f.dur(pattern.avgS)} (${pattern.n} trips).</p>` : '';
    mem = `<div class="block"><h3>Your history here · ${hist.visits} trip${hist.visits > 1 ? 's' : ''}</h3>
      <div class="stats">
        ${stat('Last trip', f.dur(hist.lastS))}${stat('Average', f.dur(hist.avgS))}${stat('Fastest', f.dur(hist.fastestS))}${stat('Visits', hist.visits)}
        ${stat('Avg speed', f.mph(hist.avgSpeedMs) + ' mph')}${stat('Moving avg', hist.movingAvgMs ? f.mph(hist.movingAvgMs) + ' mph' : '–')}${stat('Highest', f.mph(hist.maxSpeedMs) + ' mph')}${stat('Last visit', f.date(hist.lastAt))}
      </div>${cmp}${pat}${demoHere ? `<p class="fine">Plus ${demoHere} demo drive${demoHere > 1 ? 's' : ''}, not counted.</p>` : ''}</div>`;
  }

  const btns = route ? `<div class="btns">${startReal ? '<button class="primary" data-act="start"><svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M12 2 4.5 20.3l.7.7L12 18l6.8 3 .7-.7z"/></svg>Start</button>' : ''}<button class="ghost" data-act="demo">Demo drive</button></div>${gpsNote ? `<p class="fine">${gpsNote}</p>` : ''}` : '';
  return `<div class="grab"></div><div class="head"><div><h2>${f.esc(dest.name)}</h2><p class="sub">${f.esc(dest.sub)}</p></div>${closeBtn}</div>${top}${btns}${mem}`;
}

// ---- driving display ----
export function hud(el, {step, next, toTurn, leftS, remainingM, live, demo, simX, hist, destName}) {
  el.arrow.innerHTML = arrowSvg(step);
  el.bdist.textContent = f.dist(toTurn, true);
  el.binstr.textContent = stepText(step, destName);
  if (next && next.at - step.at < 400) { el.bthen.innerHTML = `Then <svg viewBox="0 0 48 48">${arrowSvg(next)}</svg> ${f.esc(stepText(next, destName))}`; el.bthen.classList.remove('hide'); }
  else el.bthen.classList.add('hide');
  el.spd.textContent = f.mph(live.currentMs);
  el.nleft.textContent = f.dur(leftS);
  // arrival clock: real trips use the wall clock; demo trips convert simulated seconds at the demo speed
  el.nsub.textContent = `${f.dist(remainingM)} · ${f.time(Date.now() + leftS * 1000 / (demo ? simX : 1))}`;
  let h = `<span>${demo ? 'Simulated' : 'Trip'} <strong class="num">${f.clock(live.elapsedS)}</strong></span><span>Top <strong class="num">${f.mph(live.maxSpeedMs)} mph</strong></span>`;
  if (hist) {
    const diff = (live.elapsedS + leftS) - hist.avgS;
    h += Math.abs(diff) < 60 ? '<span>On track for your average</span>' : `<span class="${diff < 0 ? 'good' : 'bad'}">On track for ${f.dur(Math.abs(diff))} ${diff < 0 ? 'under' : 'over'} your average</span>`;
  }
  if (demo) h += `<span>${demoChip}</span>`;
  el.hud2.innerHTML = h;
}

// ---- trip report (after arriving, or opened from history) ----
export function report(t, {before, fromHistory}) {
  const demo = t.kind === 'demo', D = tripDuration(t);
  let head;
  if (!before) head = `<div class="callout">First trip here${demo ? ' (demo)' : ''}. Next time you'll see how it compares.</div>`;
  else {
    const d = D - before.lastS;
    head = Math.abs(d) < 30 ? '<div class="callout">About the same as last time.</div>'
      : `<div class="callout ${d < 0 ? 'good' : 'bad'}">${f.dur(Math.abs(d), true)} ${d < 0 ? 'quicker' : 'slower'} than last time.</div>`;
  }
  const timeLabel = demo ? 'Simulated time' : 'Trip time';
  const eta = t.estimatedS != null ? `<div class="block"><h3>Estimate vs actual</h3><div class="eta">
      <span>Estimated <strong class="num">${f.dur(t.estimatedS)}</strong></span>
      <span>${demo ? 'Simulated' : 'Actual'} <strong class="num">${f.dur(D, true)}</strong></span>
      <span><strong>${f.diffWords(t.etaDiffS)}</strong></span>
      ${!demo && t.estimatedArrivalAt ? `<span>Expected ${f.time(t.estimatedArrivalAt)}, arrived <strong>${f.time(t.arrivedAt)}</strong></span>` : ''}
    </div></div>` : '';
  const cmp = before ? `<div class="block"><h3>Compared with your ${demo ? 'demo ' : ''}history here</h3><div class="compare">
      <div class="me"><span>This trip</span><strong class="num">${f.dur(D, true)}</strong></div>
      <div><span>Previous</span><strong class="num">${f.dur(before.lastS, true)}</strong></div>
      <div><span>Average</span><strong class="num">${f.dur(before.avgS, true)}</strong></div>
      <div><span>Fastest</span><strong class="num">${f.dur(Math.min(before.fastestS, D), true)}</strong></div>
      <div><span>Visits</span><strong class="num">${before.visits + 1}</strong></div></div></div>` : '';
  const q = t.quality, dropped = q ? q.rejected.accuracy + q.rejected.jump : 0;
  return `<div class="grab"></div><div class="head"><div><h2>${fromHistory ? f.esc(t.dest.name) : "You've arrived"}${demo ? demoChip : ''}</h2>
      <p class="sub">${fromHistory ? '' : f.esc(t.dest.name) + ' · '}${f.date(t.departedAt)}, ${f.time(t.departedAt)} to ${f.time(t.arrivedAt)}</p></div>${fromHistory ? closeBtn : ''}</div>
    ${fromHistory ? '' : head}
    <div id="minimap"></div>
    <div class="stats" style="margin-top:14px">
      ${stat(timeLabel, f.dur(D, true))}${stat('Distance', f.dist(t.distanceM))}${stat('Top speed', f.mph(t.maxSpeedMs) + ' mph')}${stat('Moving time', t.movingS != null ? f.dur(t.movingS, true) : '–')}
      ${stat('Avg speed', f.mph(t.avgSpeedMs) + ' mph')}${stat('Moving avg', t.movingAvgMs ? f.mph(t.movingAvgMs) + ' mph' : '–')}${demo ? stat('Real time', t.elapsedS != null ? f.clock(t.elapsedS) : '–') : ''}
    </div>
    ${eta}${cmp}
    <p class="fine">${demo ? 'Demo drives use a pretend car and a sped-up clock. They are kept apart and never count toward your real records. ' : ''}Speeds come from GPS and can be off by a few mph; top speed only counts if it held for several readings${dropped ? ` (${dropped} unreliable GPS reading${dropped > 1 ? 's' : ''} ignored)` : ''}.${t.migrated ? ' Saved by an older version, so some details are missing.' : ''}</p>
    <div class="btns">${fromHistory ? `<button class="ghost small danger" data-del="${f.esc(t.id)}">Delete trip</button>` : '<button class="primary" data-act="done">Done</button><button class="ghost" data-act="trips">See all trips</button>'}</div>`;
}

// ---- trips + dashboard ----
export function trips(kind, lt, counts) {
  const tabs = `<div class="seg" role="tablist"><button data-kind="real" class="${kind === 'real' ? 'on' : ''}">Real trips (${counts.real})</button><button data-kind="demo" class="${kind === 'demo' ? 'on' : ''}">Demo drives (${counts.demo})</button></div>`;
  const top = `<div class="grab"></div><div class="head"><h2>Your driving</h2>${closeBtn}</div>${tabs}`;
  if (!lt) return top + `<p class="muted" style="margin-top:14px">${kind === 'real' ? 'No real trips yet. Pick a destination, drive there, and your times and speeds show up here.' : 'No demo drives yet. Pick a destination and tap Demo drive to try Roadlog without driving.'}</p>`;
  const demo = kind === 'demo';
  const tile = (l, v) => `<div><span>${l}</span><strong class="num">${v}</strong></div>`;
  const per = (p, l) => `<li><span>${l}</span><strong class="num">${p.trips} trip${p.trips === 1 ? '' : 's'} · ${f.dist(p.distanceM)} · ${p.timeS ? f.dur(p.timeS) : '0 min'}</strong></li>`;
  return top + `${demo ? '<p class="fine">Demo numbers use simulated time and never mix with your real driving.</p>' : ''}
    <div class="tiles">${tile('Trips', lt.trips)}${tile('Distance', f.dist(lt.distanceM))}${tile(demo ? 'Simulated time' : 'Driving time', f.dur(lt.timeS))}
      ${tile('Avg speed', f.mph(lt.avgSpeedMs) + ' mph')}${tile('Moving avg', lt.movingAvgMs ? f.mph(lt.movingAvgMs) + ' mph' : '–')}${tile('Top speed', lt.topSpeed ? f.mph(lt.topSpeed.maxSpeedMs) + ' mph' : '–')}</div>
    <ul class="facts">
      ${per(lt.week, 'This week')}${per(lt.month, 'This month')}
      ${lt.quickest ? `<li><span>Quickest trip</span><strong>${f.esc(lt.quickest.dest.name)} · ${f.mph(lt.quickest.avgSpeedMs)} mph avg</strong></li>` : ''}
      ${lt.longest ? `<li><span>Longest trip</span><strong>${f.esc(lt.longest.dest.name)} · ${f.dist(lt.longest.distanceM)}</strong></li>` : ''}
      ${lt.mostVisited ? `<li><span>Most visited</span><strong>${f.esc(lt.mostVisited.dest.name)} · ${lt.mostVisited.trips.length}×</strong></li>` : ''}
      ${lt.topSpeed ? `<li><span>Top speed</span><strong>${f.mph(lt.topSpeed.maxSpeedMs)} mph · ${f.date(lt.topSpeed.departedAt)}</strong></li>` : ''}
    </ul>
    <h3 style="margin-top:18px">Places</h3>
    ${lt.groups.map((g, gi) => {
      const l = [...g.trips].sort((a, b) => b.arrivedAt - a.arrivedAt), ds = l.map(tripDuration).filter(x => x != null);
      return `<div class="dest"><div class="head"><div><h4>${f.esc(g.dest.name)}</h4><p class="sub">${f.esc(g.dest.sub)}</p></div><button class="ghost small" data-go="${gi}">Go</button></div>
        <div class="stats">${stat('Last', f.dur(ds[0]))}${stat('Average', f.dur(ds.reduce((a, b) => a + b, 0) / ds.length))}${stat('Fastest', f.dur(Math.min(...ds)))}${stat('Visits', l.length)}</div>
        <details><summary>All ${l.length} trip${l.length > 1 ? 's' : ''}</summary>
          <div class="row h" style="min-height:0"><span>Date</span><span>Time</span><span>Distance</span><span>Top</span></div>
          ${l.map(t => `<button class="row" data-trip="${f.esc(t.id)}"><span>${f.date(t.departedAt)} ${f.time(t.departedAt)}</span><span class="num">${f.dur(tripDuration(t), true)}</span><span class="num">${f.dist(t.distanceM)}</span><span class="num">${f.mph(t.maxSpeedMs)} mph</span></button>`).join('')}
        </details></div>`;
    }).join('')}
    <p class="fine">Saved only in this browser on this phone. Top speed is what GPS measured, shown as a record, not a goal.</p>`;
}
