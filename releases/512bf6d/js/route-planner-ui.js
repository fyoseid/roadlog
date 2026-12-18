// ChatGPT — parked route-preview tools; engine calculations remain in nav/.
import * as f from './format.js';
import {sameStops, routePlanMatches, sameAvoid, respectsAvoid} from './ui.js';
import {stopsWithPlace} from './nav/along.js';

export function localInput(ms) {
  const d = new Date(ms), pad = n => String(n).padStart(2, '0');
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
}
export function futureTime(value, now=Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) && localInput(ms)===value && ms>now ? ms : null;
}
const dateTime = ms => new Date(ms).toLocaleString([], {month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
export function checkedSet(opts, set) {
  if (!routePlanMatches({origin:opts.origin,destination:opts.destination,stops:opts.stops},set) || !sameStops(opts.stops,set.stops) ||
      !sameAvoid(set.avoidRequested,opts.avoid) || !set.routes.every(r=>respectsAvoid(r,opts.avoid) &&
      Number.isFinite(r.durationS) && r.durationS>0 && Number.isFinite(r.distanceM) && r.distanceM>=0)) {
    throw Object.assign(new Error('Route service did not preserve the requested plan.'),{code:'plan_mismatch'});
  }
  return set;
}
export function canInsert(route, place, roundTrip, stops) {
  const p=stopsWithPlace(route,0,place);
  return !(route.stops??[]).some(s=>s[0]===place.lat&&s[1]===place.lon) && stops.length<(roundTrip?7:8) && (!roundTrip || p.insertAt<route.stops.length) &&
    sameStops(p.stops.filter((_,i)=>i!==p.insertAt),route.stops??[]);
}
export function timeResult(p) {
  if (!p) return '';
  const sources = {traffic_forecast:'Traffic forecast',route:'Route estimate (no forecast for this time)',your_trips:'Your real trip history'};
  const basis=(p.sources||[]).map(s=>sources[s.kind]).filter(Boolean).join(' + ');
  return '<div class="personal-estimate"><strong>'+ (p.mode==='arrive_by'?'Suggested departure: '+dateTime(p.leaveAt):'Typical arrival: '+dateTime(p.arriveAt))+'</strong><small>'+
    (p.mode==='arrive_by'?'Typical latest departure: '+dateTime(p.latestLeaveAt):'Estimated arrival range: '+dateTime(p.earliestArriveAt)+' – '+dateTime(p.latestArriveAt))+
    '</small><small>Estimated driving time: '+f.dur(p.lowS)+' – '+f.dur(p.highS)+'</small><small>'+f.esc(basis)+'. Estimate, not a guarantee. Allow extra time for stops and conditions.</small>'+
    (p.late?'<small>Requested arrival may not be achievable even leaving now.</small>':p.tight?'<small>Suggested departure has passed; allow for possible delay.</small>':'')+'</div>';
}
export function plannerView(p,cats,full=false) {
  const along=p.along||{}, when=p.when||{};
  return `<section class="stop-editor route-planner" aria-label="Search along route">
    <h3>Find a stop along this route</h3><p class="fine">While parked only. Searches up to 25 miles ahead. Estimates compare newly calculated routes with and without a stop; your selected alternative may differ. Stop duration is not included. Round trips can add stops before the turnaround.</p>
    <label>Category <select data-planner="category">${cats.map(c=>`<option value="${f.esc(c.id)}" ${c.id===p.category?'selected':''}>${f.esc(c.label)}</option>`).join('')}</select></label>
    <button class="ghost" data-act="planner-search" ${full||along.loading?'disabled':''}>Find stops</button>
    <div role="status">${full?'<p class="fine">Remove a stop to add another.</p>':along.loading?'<p class="fine">Finding places and calculating detours…</p>':along.error?`<p class="fine">${f.esc(along.error)}</p>`:along.results?.length?`<ol>${along.results.map((r,i)=>`<li><div><b>${f.esc(r.name||'Mapped place')}</b><small>${f.dist(r.aheadM)} along route · ${r.error?'Detour estimate unavailable':`+${Math.ceil(r.addedS/60)} min · +${f.dist(r.addedM)} · arrive ${dateTime(r.etaMs)}${r.trafficAware?'':' (no live traffic)'}`}</small></div>${r.error?'':`<button data-act="planner-add" class="planner-add" data-index="${i}">Add stop</button>`}</li>`).join('')}</ol>`:along.results?'<p class="fine">No eligible mapped places found in this corridor.</p>':''}</div>
    </section><section class="stop-editor route-planner" aria-label="Departure and arrival planner"><h3>Plan a time</h3><p class="fine">Uses a newly calculated route from the planned start. While parked only.</p>
    <label>Plan by <select data-planner="mode"><option value="arrive_by" ${p.mode==='arrive_by'?'selected':''}>Arrive by</option><option value="depart_at" ${p.mode==='depart_at'?'selected':''}>Depart at</option></select></label>
    <label>Local date and time <input type="datetime-local" data-planner="date" value="${f.esc(p.date)}"></label>
    <button class="ghost" data-act="planner-time" ${when.loading?'disabled':''}>Calculate estimate</button><div role="status">${when.loading?'<p class="fine">Calculating…</p>':when.error?`<p class="fine">${f.esc(when.error)}</p>`:timeResult(when.result)}</div></section>`;
}

// Active trip changes require actual fresh, accepted and stationary GPS,
// plus the user's explicit acknowledgement in the dialog. Speed is not proof of parking.
export function driveStopReady(d, now) {
  const s=d?.latestState, fix=d?.latestFix;
  return !!d && !d.demo && !d.gate?.busy && d.latestStateRoute===d.route &&
    d.stopFixAccepted===true && s?.gps==='ok' && s.routeState==='on_route' && !s.arrived &&
    Number.isFinite(s.alongM) && Number.isFinite(fix?.t) && now-fix.t>=-1000 && now-fix.t<=3000 &&
    Number.isFinite(fix.lat) && Number.isFinite(fix.lon) && Number.isFinite(fix.speed) && fix.speed>=0 && fix.speed<0.5;
}
export function driveStopPlan(route, fromM, place, remaining, roundTrip) {
  if (!Number.isFinite(place?.alongM) || place.alongM<fromM || remaining.length>=8 || (roundTrip && !remaining.length)) return null;
  if ((route.stops??[]).some(s=>s[0]===place.lat&&s[1]===place.lon)) return null;
  const p=stopsWithPlace(route,fromM,place);
  // The navigator's passed-stop tolerance differs from the corridor engine.
  // In the disagreement zone, do not risk reintroducing a visited stop.
  if (!sameStops(p.stops.filter((_,i)=>i!==p.insertAt),remaining)) return null;
  if (roundTrip && p.insertAt>=remaining.length) return null;
  return p;
}
export function driveStopResults(results) {
  if (!results.length) return '<p>No eligible stops found ahead.</p>';
  return '<ol>'+results.map((r,i)=>'<li><b>'+f.esc(r.name||'Mapped place')+'</b><p class="fine">'+f.dist(r.aheadM)+' ahead · '+(r.error?'Estimate unavailable':('+'+Math.ceil(r.addedS/60)+' min · +'+f.dist(r.addedM)+' · arrive '+dateTime(r.etaMs)+(r.trafficAware?'':' (no live traffic)')))+'</p>'+(r.error?'':'<button type="button" data-drive-stop-add="'+i+'">Add stop</button>')+'</li>').join('')+'</ol>';
}
