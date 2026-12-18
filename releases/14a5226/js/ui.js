// HTML for each panel. Every value from outside (place names) goes through esc().
import * as f from './format.js';
import {tripDuration} from './store.js';
import {stepText, roundTripPlan, reversePlan} from './routing.js';
import {hav} from './geo.js';
import {normalizeAvoid} from './places.js';
export {normalizeAvoid};

const X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const closeBtn = '<button class="iconbtn" data-act="close" aria-label="Close">' + X + '</button>';
const stat = (label, value) => `<div><span>${label}</span><strong class="num">${value}</strong></div>`;
export function placeAddress(p) {
  const sub = String(p?.sub || p?.address || '').trim();
  if (sub) return p?.hasStreet===true ? sub : sub+' · Street address unavailable';
  return Number.isFinite(p?.lat) && Number.isFinite(p?.lon) ?
    `Address unavailable · ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : 'Address unavailable';
}
export const sameStops = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((p,i)=>Array.isArray(p)&&Array.isArray(b[i])&&p.length===2&&p[0]===b[i][0]&&p[1]===b[i][1]);
const demoChip = '<span class="chip">Demo drive</span>';

// Keep the mapped value, visible warning and accessible description in sync.
export function renderSpeedLimit({sign,value,warning}, limit=null, over=false) {
  const known = Number.isFinite(limit) && limit > 0;
  const active = known && over === true;
  value.textContent = known ? String(limit) : '–';
  sign.classList.toggle('over', active);
  warning.classList.toggle('hide', !active);
  sign.setAttribute('aria-label', known
    ? (active ? 'Over the mapped speed limit: ' : 'Mapped speed limit: ') + limit + ' mph'
    : 'Mapped speed limit unavailable');
}

// ---- turn arrows ----
const ANG = {'sharp_left': -135, 'left': -90, 'slight_left': -40, 'straight': 0, 'slight_right': 40, 'right': 90, 'sharp_right': 135};
// Lane arrows for the next maneuver: lanes that work for the route are bright, the others dim.
export function laneRow(lanes) {
  if (!Array.isArray(lanes) || lanes.length < 2) return '';
  const st = 'stroke="currentColor" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  const one = d => d === 'uturn' ? `<path d="M30 42V18a8 8 0 0 0-16 0v10" ${st}/><path d="M8 23l6 6 6-6" ${st}/>`
    : `<g transform="rotate(${ANG[d] ?? 0} 24 26)"><path d="M24 43V10M13 21 24 10l11 11" ${st}/></g>`;
  const usable = lanes.flatMap((l, i) => l.valid === true ? [i + 1] : []);
  if (!usable.length || usable.length === lanes.length) return '';
  const ok = usable.length;
  // The visual highlight is not meaningful to screen readers: announce actual lane positions.
  const positions = ok === 1 ? 'lane ' + usable[0] : 'lanes ' + usable.join(', ');
  return `<span class="sr-only">Use ${ok === 1 ? 'the highlighted lane' : 'one of the ' + ok + ' highlighted lanes'}: ${positions} of ${lanes.length}, counting from the left.</span>` +
    lanes.map(l => `<span class="lane${l.valid ? ' ok' : ''}" aria-hidden="true"><svg viewBox="0 0 48 48">${l.dirs.slice(0, 2).map(one).join('')}</svg></span>`).join('');
}
export function arrowSvg(s) {
  const st = 'stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  if (!s || s.type === 'arrive' || s.type === 'waypoint') return `<circle cx="24" cy="19" r="9" ${st}/><path d="M24 28v14" ${st}/>`;
  if (s.modifier === 'uturn') return `<path d="M30 42V18a8 8 0 0 0-16 0v10" ${st}/><path d="M8 23l6 6 6-6" ${st}/>`;
  if (s.type === 'roundabout' || s.type === 'exit_roundabout') return `<circle cx="24" cy="22" r="8" ${st}/><path d="M24 44V30M30 16l7-7M31 9h6v6" ${st}/>`;
  const a = s.type === 'depart' ? 0 : (ANG[s.modifier] ?? 0);
  return `<g transform="rotate(${a} 24 26)"><path d="M24 43V10M13 21 24 10l11 11" ${st}/></g>`;
}

// Planned stops are coordinates chosen on the map, not inferred addresses.
export function editStops(stops, action, index, point) {
  const next=stops.map(p=>p.slice());
  if(action==='add' && next.length<8 && Array.isArray(point) && point.length===2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0])<=90 && Math.abs(point[1])<=180) next.push(point.slice());
  if(Number.isInteger(index)&&index>=0&&index<next.length){
    if(action==='remove') next.splice(index,1);
    const other=index+(action==='up'?-1:action==='down'?1:0);
    if(other!==index&&other>=0&&other<next.length) [next[index],next[other]]=[next[other],next[index]];
  }
  return next;
}
export function stopEditor(stops, adding=false, max=8) {
  return `<div class="stop-editor"><h3>Stops (${stops.length}/${max})</h3>${stops.length?`<ol>${stops.map((p,i)=>`<li><div><b>Stop ${i+1}</b><small>${p[0].toFixed(5)}, ${p[1].toFixed(5)}</small></div><button data-act="stop-up" data-index="${i}" aria-label="Move stop ${i+1} up" ${i===0?'disabled':''}>↑</button><button data-act="stop-down" data-index="${i}" aria-label="Move stop ${i+1} down" ${i===stops.length-1?'disabled':''}>↓</button><button data-act="stop-remove" data-index="${i}" aria-label="Remove stop ${i+1}">×</button></li>`).join('')}</ol>`:''}<button class="ghost" data-act="${adding?'stop-cancel':'stop-add'}" ${!adding&&stops.length>=max?'disabled':''}>${adding?'Cancel map selection':'+ Add stop on map'}</button>${adding?'<p class="fine">Tap the map to add a stop.</p>':''}</div>`;
}
// Preview state is separate from the engine route; round trips end at the selected start.
export function previewPlan(origin, dest, stops, roundTrip=false) {
  const plan={origin:origin.ll.slice(),destination:[dest.lat,dest.lon],stops:stops.map(p=>p.slice())};
  return roundTrip ? roundTripPlan(plan) : plan;
}
export function reversedPreview(origin,dest,stops) {
  const plan=reversePlan(previewPlan(origin,dest,stops));
  return {origin:{ll:plan.origin,name:dest.name,fixed:true},dest:{name:origin.name||'Previous start',lat:plan.destination[0],lon:plan.destination[1]},stops:plan.stops};
}
export function routeEnd(origin,dest,roundTrip=false) {
  return roundTrip ? {name:'Starting point',sub:'Round trip via '+dest.name,lat:origin.ll[0],lon:origin.ll[1]} : {...dest};
}
export function atPlannedStart(origin,fix) {
  return !!fix && !!origin && hav(origin.ll,[fix.lat,fix.lon])<=60;
}
export function routePlanMatches(plan,set) {
  return !!set?.routes?.length && sameStops([plan.origin,plan.destination],[set.origin,set.destination]) &&
    set.routes.every(r=>sameStops(plan.stops,r.stops??[]) && (!plan.roundTrip || r.roundTrip===true));
}
export function routeModeControls({roundTrip=false,fixed=false,originName='',stops=[],addingStop=false,hasGps=false}={}) {
  return `<fieldset class="route-mode"><legend>Route type</legend><div class="route-mode-actions"><button data-act="round-trip" type="button" aria-pressed="${roundTrip}" ${addingStop||(!roundTrip&&stops.length>=8)?'disabled':''}>Round trip</button><button data-act="reverse-route" type="button" ${addingStop||roundTrip?'disabled':''}>Reverse</button></div>${roundTrip?'<p class="fine">Visit the destination, then return to the start. Up to 7 other stops.</p>':stops.length>=8?'<p class="fine">Remove a stop to enable a round trip.</p>':''}${fixed?`<p class="fine">Planned start: ${f.esc(originName||'Map point')}</p>${hasGps?'<button class="ghost" data-act="use-current-start">Use my location as start</button>':''}`:''}</fieldset>`;
}
// Avoid preferences are only requests; the provider must echo what it actually applied.
const AVOID_LABELS = {motorway:'highways',toll:'tolls',ferry:'ferries'};
export function sameAvoid(a,b) {
  const x=normalizeAvoid(a), y=normalizeAvoid(b);
  return x.length===y.length && x.every((k,i)=>k===y[i]);
}
const AVOID_KEY='roadlog.routeAvoid.v1';
export function readAvoid() {
  try { return normalizeAvoid(JSON.parse(localStorage.getItem(AVOID_KEY))); } catch { return []; }
}
export function saveAvoid(value) {
  const next=normalizeAvoid(value);
  try { localStorage.setItem(AVOID_KEY,JSON.stringify(next)); } catch {}
  return next;
}
export function toggleAvoid(value,key,persist=true) {
  const next=normalizeAvoid(value);
  if(!Object.hasOwn(AVOID_LABELS,key))return next;
  const updated=normalizeAvoid(next.includes(key)?next.filter(k=>k!==key):[...next,key]);
  return persist?saveAvoid(updated):updated;
}
export function avoidOptions(value) {
  const selected=normalizeAvoid(value);
  return `<fieldset class="avoid-options"><legend>Avoid on this route</legend>${Object.entries(AVOID_LABELS).map(([key,label])=>`<button type="button" data-act="avoid-toggle" data-avoid="${key}" aria-pressed="${selected.includes(key)}">${label[0].toUpperCase()+label.slice(1)}</button>`).join('')}</fieldset>`;
}
export function avoidNotice(route) {
  const wanted=normalizeAvoid(route?.avoidRequested), applied=normalizeAvoid(route?.avoid);
  if(!wanted.length)return '';
  const missing=wanted.filter(k=>!applied.includes(k)).map(k=>AVOID_LABELS[k]).join(', ');
  if(route.avoidRelaxed)return 'No route found with your avoid options; this route may use '+wanted.map(k=>AVOID_LABELS[k]).join(', ')+'.';
  if(!applied.length)return 'Avoid options need live traffic service; showing the normal route.';
  if(missing)return 'Avoid options not fully applied; this route may use '+missing+'.';
  return '';
}
// Do not offer a faster route that silently abandons requested avoidance.
export function respectsAvoid(route,wanted) {
  return sameAvoid(route?.avoidRequested,wanted) && sameAvoid(route?.avoid,wanted) && !route?.avoidRelaxed;
}
// Compare the provider's returned routes; no implied coverage beyond these options.
export function routeChoiceCards(routes, selected) {
  if (!Array.isArray(routes) || routes.length < 2) return '';
  const estimates=routes.map(r=>previewMinutes(r.durationS)).filter(v=>v!==null);
  const fastest=estimates.length?Math.min(...estimates):null;
  return `<section class="route-comparison" aria-label="Compare available routes"><h3>Compare routes</h3><div class="alts" role="radiogroup" aria-label="Available routes">${routes.map((r,i)=>{
    const labels=(r.labels||[]).filter(x=>x==='fastest'||x==='shortest').map(x=>x==='fastest'?'Fastest':'Shortest');
    const mins=previewMinutes(r.durationS);
    const delta=fastest===null||mins===null?null:mins-fastest;
    const diff=delta===null||labels.includes('Fastest')?'':delta===0?'Same rounded ETA':'+'+delta+' min vs fastest';
    return `<button class="alt${i===selected?' on':''}" data-route="${i}" role="radio" aria-checked="${i===selected}"><span class="route-choice-title">${labels.length?labels.join(' · '):'Alternative '+(i+1)}</span><b class="num">${f.dur(r.durationS)}</b><span class="num">${f.dist(r.distanceM)}</span><small>${f.esc(r.summary||'Route '+(i+1))}</small>${diff?`<span class="route-difference">${diff}</span>`:''}</button>`;
  }).join('')}</div></section>`;
}
export function personalTripEstimate(prediction) {
  if (!prediction || !Number.isInteger(prediction.n) || prediction.n<3 ||
      ![prediction.medianS,prediction.lowS,prediction.highS].every(v=>Number.isFinite(v)&&v>0)) return '';
  const typical=f.dur(prediction.medianS), lo=f.dur(prediction.lowS), hi=f.dur(prediction.highS);
  const sample=prediction.scope==='same_time'?'similar time of day':'all times';
  return `<div class="personal-estimate"><strong>Your typical trip here</strong><b class="num">${typical}</b><small>${lo===hi?'Middle half: '+lo:'Middle half: '+lo+'–'+hi} · ${prediction.n} real trips (${sample}).</small><small>History for this destination, not a live ETA. Starting points may differ.</small></div>`;
}

// ---- destination preview: current route estimate, then personal history ----
export function preview({dest, route, routes = [], sel = 0, startReal, gpsNote, hist, pattern, demoHere, error, saved, fromM, stops=null, addingStop=false, avoid=null, routeTemplate=null, prediction=null, planOptions=null, trafficAgeMs=0}) {
  let top;
  if (error) top = `<p class="muted" style="margin-top:12px">${f.esc(error)}</p><div class="btns"><button class="ghost" data-act="retry">Try again</button></div>`;
  else if (!route) top = '<div class="big" style="margin-top:12px"><span class="t num" style="color:#a7b1af">…</span><span class="e">Finding the best route</span></div>';
  else top = `<h3 style="margin-top:14px">${planOptions?.roundTrip?'Round trip · return to start':'This route now'}</h3>
    <div class="big"><span class="t num">${f.dur(route.duration)}</span><span class="d num">${f.dist(route.distance)}</span><span class="e">Arrive ${f.time(Date.now() + route.duration * 1000)}</span></div>
    ${route.summary ? `<div class="via">via ${f.esc(route.summary)}</div>` : ''}
    ${routeChoiceCards(routes,sel)}
    <div id="previewTraffic">${trafficPreview(route,trafficAgeMs)}</div>${avoidNotice(route)?`<p class="avoid-warning" role="status">${f.esc(avoidNotice(route))}</p>`:''}`;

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

  const btns = route && !addingStop ? `<div class="btns">${startReal ? '<button class="primary" data-act="start"><svg width="20" height="20" viewBox="0 0 24 24" fill="#fff"><path d="M12 2 4.5 20.3l.7.7L12 18l6.8 3 .7-.7z"/></svg>Start</button>' : ''}<button class="ghost" data-act="demo">Demo drive</button></div>${gpsNote ? `<p class="fine">${gpsNote}</p>` : ''}` : '';
  const meta = [dest.category, fromM != null ? f.dist(fromM) + ' away' : ''].filter(Boolean).join(' · ');
  const back = dest.fromList ? '<button class="iconbtn" data-act="back" aria-label="Back to results"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' : '';
  return `<button class="grab" type="button" aria-label="Swipe up to expand or down to collapse"></button><div class="head">${back}<div style="flex:1"><h2>${f.esc(dest.name)}</h2>${meta ? `<p class="sub">${f.esc(meta)}</p>` : ''}<p class="sub">${f.esc(placeAddress(dest))}</p>
      ${dest.status ? `<p class="sub"><em class="${dest.status.open ? 'op' : 'cl'}" style="font-style:normal;font-weight:600">${f.esc(dest.status.text)}</em></p>` : ''}</div>
    <button class="iconbtn" data-act="save" aria-label="${saved ? 'Edit saved location' : 'Save and name this place'}" title="${saved?'Edit saved location':'Save location'}">${starIcon(saved)}</button>${closeBtn}</div>${top}${btns}${route?personalTripEstimate(prediction):''}${stops!==null||avoid!==null?`<section class="planning-options" aria-label="Plan your route">${planOptions?routeModeControls({...planOptions,stops:stops??[],addingStop}):''}${stops===null?'':stopEditor(stops,addingStop,planOptions?.roundTrip?7:8)}${avoid===null?'':avoidOptions(avoid)}${stops===null||addingStop?'':routeTemplateControl(routeTemplate)}</section>`:''}${planOptions?.roundTrip?'<p class="fine">Round-trip duration is not compared with one-way trip history.</p>':mem}`;
}

// Load the optional Claude engine only when a real drive has a traffic-aware
// route. A reroute may recover from OSRM; don't let a late import attach to
// an ended drive or initialize twice. This does not make any API requests.
export function ensureTrafficMonitor(drive, isCurrent, load=()=>import('./nav/traffic.js'), now=Date.now) {
  if(!drive || drive.demo || !drive.route?.trafficAware || drive.monitor || !isCurrent()) return Promise.resolve(false);
  if(drive.trafficLoad) return drive.trafficLoad;
  const pending=Promise.resolve().then(load).then(mod=>{
    if(!isCurrent() || drive.demo || !drive.route?.trafficAware || drive.monitor) return false;
    const monitor=mod.createTrafficMonitor();
    monitor.checked(now());
    drive.trafficApi=mod;drive.monitor=monitor;
    return true;
  }).catch(()=>false).finally(()=>{if(drive.trafficLoad===pending)drive.trafficLoad=null;});
  drive.trafficLoad=pending;
  return pending;
}
// Use the same minute rounding and one-minute minimum as the main ETA.
const previewMinutes = seconds => Number.isFinite(seconds) && seconds>=0 ? Math.max(1,Math.round(seconds/60)) : null;
export function trafficSnapshot(route, alongM) {
  const live=route?.liveTraffic;
  return live && Number.isFinite(alongM) && alongM>=live.alongM-50 ? live : null;
}
export function refreshCheckedTraffic(api, route, state, set, stops) {
  if(typeof api?.refreshTraffic!=='function'||!set?.trafficAware||!Array.isArray(set.routes))return false;
  const routes=set.routes.filter(r=>r&&sameStops(stops,r.stops??[]));
  return !!routes.length&&api.refreshTraffic(route,state,{...set,routes})===true;
}
// UI freshness policy: two normal three-minute check intervals. This does not
// alter the provider/monitor schedule or discard the navigation engine's ETA.
export const TRAFFIC_MAX_AGE_MS = 6 * 60 * 1000;
export function trafficDataAge(route,alongM,requestedAt,now=Date.now()) {
  const stamp=trafficSnapshot(route,alongM)?.at??requestedAt;
  return Number.isFinite(stamp)&&Number.isFinite(now)&&stamp<=now ? now-stamp : null;
}
export const trafficFresh=age=>Number.isFinite(age)&&age>=0&&age<TRAFFIC_MAX_AGE_MS;
export function trafficAgeLabel(age) {
  if(!Number.isFinite(age)||age<0)return 'age unknown';
  return age<60000?'under 1 min old':Math.floor(age/60000)+' min old';
}
export function trafficPreview(route,ageMs=0) {
  if(!route?.trafficAware) return '<p class="fine">Estimate without live traffic'+(route?.trafficError?' ('+trafficErrorText(route.trafficError)+')':'')+'.</p>';
  if(!trafficFresh(ageMs))return `<p class="fine traffic-stale">Traffic data ${trafficAgeLabel(ageMs)}. ETA is an older estimate; current delay unavailable.</p>`;
  const typical=Number.isFinite(route.durationTypicalS)?' · Typical '+f.dur(route.durationTypicalS):'';
  const totalMin=previewMinutes(route.duration ?? route.durationS), typicalMin=previewMinutes(route.durationTypicalS);
  const difference=totalMin!==null&&typicalMin!==null?totalMin-typicalMin:null;
  const delay=Number.isFinite(route.trafficDelayS)&&difference!==null
    ?(difference>=0?' · +'+difference+' min traffic':' · '+(-difference)+' min faster than typical'):' · Delay unavailable';
  return `<p class="fine">Live traffic (Mapbox) estimate${typical}${delay} · ${trafficAgeLabel(ageMs)}</p>${trafficLegend(route)}`;
}
export function trafficLegend(route, alongM) {
  return route?.trafficAware&&(trafficSnapshot(route,alongM)?.traffic??route.traffic)?.length?'<div class="traffic-legend" aria-label="Mapped traffic congestion"><span class="traffic-low">Free</span><span class="traffic-moderate">Moderate</span><span class="traffic-heavy">Heavy</span><span class="traffic-severe">Severe</span><span class="traffic-unknown">Unknown</span></div>':'';
}
export function trafficDelayText(route, state, data, demo=false, ageMs=0) {
  if(demo||!route?.trafficAware||state?.gps!=='ok'||state?.routeState!=='on_route'||!data?.available) return '';
  if(!trafficFresh(ageMs))return '';
  const age=Number.isFinite(ageMs)&&ageMs>=60000?' · '+Math.floor(ageMs/60000)+' min old':'';
  return 'Live traffic (Mapbox) · '+(Number.isFinite(data.delayS)?'+'+Math.ceil(Math.max(0,data.delayS)/60)+' min traffic estimate':'Delay unavailable')+age;
}
// Express the nearest known heavy/severe segment, not a guessed incident.
export function trafficAheadText(segments) {
  if(!Array.isArray(segments))return '';
  const run=segments.filter(s=>['heavy','severe'].includes(s?.level)&&Number.isFinite(s.fromM)&&Number.isFinite(s.toM)&&s.fromM>=0&&s.toM>s.fromM)
    .sort((a,b)=>a.fromM-b.fromM)[0];
  if(!run)return '';
  return (run.level==='heavy'?'Heavy':'Severe')+' traffic '+(run.fromM<25?'ahead now':'in '+f.dist(run.fromM,true));
}
// Why live traffic is missing, in plain words (provider error codes from js/nav/provider.js).
export function trafficErrorText(code) {
  return ({unauthorized:'Mapbox rejected the key for this page',rate_limited:'Mapbox request limit reached',
    timeout:'Mapbox took too long',network:"couldn't reach Mapbox",bad_response:'Mapbox sent an error'})[code]||'Mapbox error';
}
export function drivingTrafficView({route,state,data,demo=false,ageMs=null,ready=false}={}) {
  if(demo||!route)return {label:'',legend:'',colors:false};
  if(!route.trafficAware)return {label:'Traffic unavailable'+(route.trafficError?' ('+trafficErrorText(route.trafficError)+')':'')+' · ETA without live traffic',legend:'',colors:false};
  if(!trafficFresh(ageMs))return {label:'Traffic data '+trafficAgeLabel(ageMs)+' · ETA is an older estimate',legend:'',colors:false};
  const legend=trafficLegend(route,state?.alongM);
  if(!ready||!data?.available)return {label:'Traffic position paused · map data '+trafficAgeLabel(ageMs),legend,colors:true};
  const label=trafficDelayText(route,state,data,false,ageMs);
  const ahead=trafficAheadText(data.segments);
  return {label:[label,ahead].filter(Boolean).join(' · '),legend,colors:true};
}
export function trafficOfferText(offer,baselineAgeMs=0) {
  if(offer?.comparedWith!=='fresh'&&!trafficFresh(baselineAgeMs))return '';
  if(!Number.isFinite(offer?.savingS)||offer.savingS<120||!Number.isFinite(offer.currentS)||offer.currentS<=0||
    !Number.isFinite(offer.route?.durationS)||offer.route.durationS<0)return '';
  return `Faster route: saves about ${Math.round(offer.savingS/60)} min${offer.comparedWith==='fresh'?'':' vs previous estimate'} · ${f.dur(offer.currentS)} → ${f.dur(offer.route.durationS)}`;
}
export function trafficResponseMatches(set,origin,destination,stops) {
  return !!set?.trafficAware&&sameStops([origin,destination],[set.origin,set.destination])&&
    Array.isArray(set.routes)&&set.routes.length>0&&set.routes.every(r=>r.trafficAware&&sameStops(stops,r.stops??[]));
}
// ---- driving display ----
// model: buildInstructionModel() output (js/nav/instruction.js). When guidance isn't reliable
// (weak/lost GPS, checking or off route) the banner says so instead of showing a live countdown.
const HOLD = {gps_lost: 'GPS lost', gps_weak: 'Weak GPS', checking_route: 'Checking…', off_route: 'Off route', unavailable: ''};
export function hud(el, {model, live, demo, simX, hist, destName}) {
  const cur = model.current, step = cur?.step || null, fol = model.following;
  const live_ = model.reliable || model.availability === 'arrived';
  el.banner?.classList.toggle('stale', !live_);
  el.arrow.innerHTML = step ? arrowSvg(step) : '';
  el.bdist.textContent = live_ && cur?.distanceM != null ? f.dist(cur.distanceM, true) : (HOLD[model.availability] ?? '');
  el.binstr.textContent = model.availability === 'off_route' ? 'Finding a new route' : step ? stepText(step, destName) : '';
  // Lane guidance when approaching a maneuver that has lane data
  if (el.blanes) {
    const html = live_ && step?.lanes && cur?.distanceM != null && cur.distanceM <= 1000 ? laneRow(step.lanes) : '';
    if (el.blanes.innerHTML !== html) el.blanes.innerHTML = html;
    el.blanes.classList.toggle('hide', !html);
  }
  // "Then" line only when the following maneuver comes soon after the current one
  if (live_ && fol && cur?.distanceM != null && fol.distanceM != null && fol.distanceM - cur.distanceM < 400) {
    el.bthen.innerHTML = `Then <svg viewBox="0 0 48 48">${arrowSvg(fol.step)}</svg> ${f.esc(stepText(fol.step, destName))}`; el.bthen.classList.remove('hide');
  } else el.bthen.classList.add('hide');
  if (model.gps === 'ok' && model.availability!=='checking_route') el.spd.textContent = f.mph(live.currentMs); else el.spd.textContent = '–';
  const leftS = model.remainingS ?? 0;
  el.nleft.textContent = live_ ? f.dur(leftS) : '–';
  // arrival clock: real trips use the wall clock; demo trips convert simulated seconds at the demo speed
  el.nsub.textContent = live_ ? `${f.dist(model.remainingM ?? 0)} · ${f.time(Date.now() + leftS * 1000 / (demo ? simX : 1))}` : 'ETA paused';
  let h = `<span>${demo ? 'Simulated' : 'Trip'} <strong class="num">${f.clock(live.elapsedS)}</strong></span><span>Top <strong class="num">${f.mph(live.maxSpeedMs)} mph</strong></span>`;
  if (hist) {
    const diff = (live.elapsedS + leftS) - hist.avgS;
    h += Math.abs(diff) < 60 ? '<span>On track for your average</span>' : `<span class="${diff < 0 ? 'good' : 'bad'}">On track for ${f.dur(Math.abs(diff))} ${diff < 0 ? 'under' : 'over'} your average</span>`;
  }
  if (demo) h += `<span>${demoChip}</span>`;
  el.hud2.innerHTML = h;
}

// Read-only route preview. Do not calculate navigation progress or generate voice instructions.
export function upcomingTurns(route, navState, model, destName) {
  if (!model?.reliable || model?.availability !== 'ready') return '<li class="turn-empty">Directions paused. Upcoming turns return when your route and GPS are reliable.</li>';
  const steps=route?.steps, start=navState?.stepIndex;
  if (!Array.isArray(steps) || !Number.isInteger(start) || start<0 || start>=steps.length) return '<li class="turn-empty">No upcoming directions available.</li>';
  const currentOffset=steps[start]?.atM ?? steps[start]?.at;
  const currentDistance=model.current?.distanceM;
  return steps.slice(start).map((step,i)=>{
    const offset=step?.atM ?? step?.at;
    const distance=Number.isFinite(currentDistance)&&Number.isFinite(currentOffset)&&Number.isFinite(offset)&&offset>=currentOffset ? currentDistance+offset-currentOffset : null;
    const d=distance===null?'':distance===0?'Now':f.dist(distance,true);
    return `<li class="turn-row${i===0?' turn-next':''}"><svg viewBox="0 0 48 48" aria-hidden="true">${arrowSvg(step)}</svg><div><span>${f.esc(i===0?'Next':'Then')}${d?' · '+f.esc(d):''}</span><strong>${f.esc(stepText(step,destName))}</strong></div></li>`;
  }).join('');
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
  return `<button class="grab" type="button" aria-label="Swipe up to expand or down to collapse"></button><div class="head"><div><h2>${fromHistory ? f.esc(t.dest.name) : "You've arrived"}${demo ? demoChip : ''}</h2>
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
  const top = `<button class="grab" type="button" aria-label="Swipe up to expand or down to collapse"></button><div class="head"><h2>Your driving</h2>${closeBtn}</div>${tabs}`;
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

// ---- search ----
const CAT_ICON = {
  fuel: '<path d="M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M4 20h11M7 8h5M14 9h2a1 1 0 0 1 1 1v6a1.5 1.5 0 0 0 3 0V9l-2-3"/>',
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M11 3v3"/>',
  restaurant: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 21V3c-2 1-3 4-3 8h3"/>',
  fastfood: '<path d="M4 11h16M5 11a7 7 0 0 1 14 0M5 15h14M6 15v2a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2"/>',
  grocery: '<path d="M3 4h2l2 11h11l2-8H6M9 20h.01M17 20h.01"/>',
  parking: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
  hotel: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5h.01"/>',
  pharmacy: '<path d="M12 6v12M6 12h12"/><rect x="3" y="3" width="18" height="18" rx="4"/>',
  ev: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  carwash: '<path d="M5 15l1.5-4h11l1.5 4v4H5zM7 19v1M17 19v1M8 4c0 1-1 1.5-1 2.5a1 1 0 0 0 2 0C9 5.5 8 5 8 4zM15 4c0 1-1 1.5-1 2.5a1 1 0 0 0 2 0C16 5.5 15 5 15 4z"/>',
  bank: '<path d="M3 10h18L12 4zM5 10v8M9 10v8M15 10v8M19 10v8M3 20h18"/>',
  atm: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  hospital: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 7v10M7 12h10"/>',
  mall: '<path d="M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0"/>',
  convenience: '<path d="M4 9l1-5h14l1 5M4 9h16v11H4zM10 20v-5h4v5"/>',
  hardware: '<path d="M14 6l4 4-9 9-4-4zM14 6l2-2 4 4-2 2"/>',
  bar: '<path d="M5 4h14l-7 8zM12 12v8M8 20h8"/>',
  rest: '<path d="M4 20V10l8-6 8 6v10M9 20v-6h6v6"/>',
};
const colors={fuel:'#e87924',coffee:'#9b6a46',restaurant:'#e45650',fastfood:'#f28b27',grocery:'#24966a',parking:'#3478ed',hotel:'#8255d9',pharmacy:'#d94666',ev:'#16a47d',carwash:'#168eb6',bank:'#596bb8',atm:'#596bb8',hospital:'#dc4850',mall:'#a34ccb',convenience:'#ce7c18',hardware:'#8b6d45',bar:'#8e53c6',rest:'#3478ed'};
const icon = (id, color = colors[id] || '#3677f5') => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${CAT_ICON[id] || '<path d="M12 21s7-7.5 7-12a7 7 0 0 0-14 0c0 4.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>'}</svg>`;
const clockIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#5d6967" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>';
const starIcon = on => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${on ? '#e0a100' : 'none'}" stroke="${on ? '#e0a100' : '#5d6967'}" stroke-width="1.9" stroke-linejoin="round"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>`;
const catIdFor = label => { const l = (label || '').toLowerCase(); return [['gas', 'fuel'], ['coffee', 'coffee'], ['fast food', 'fastfood'], ['restaurant', 'restaurant'], ['grocery', 'grocery'], ['parking', 'parking'], ['hotel', 'hotel'], ['motel', 'hotel'], ['pharmacy', 'pharmacy'], ['ev ', 'ev'], ['car wash', 'carwash'], ['bank', 'bank'], ['atm', 'atm'], ['hospital', 'hospital'], ['shopping', 'mall'], ['department', 'mall'], ['convenience', 'convenience'], ['hardware', 'hardware'], ['home improvement', 'hardware'], ['bar', 'bar'], ['pub', 'bar'], ['rest area', 'rest']].find(([k]) => l.startsWith(k) || l.includes(k + ' '))?.[1]; };

function resultRow(r, i, visits) {
  const v = visits(r);
  const meta = r.category || '';
  return `<button class="res" data-pick="${i}">
    <span class="ic" style="background:${(colors[catIdFor(r.category)]||'#3677f5')}18">${icon(catIdFor(r.category))}</span>
    <span class="tx"><b>${f.esc(r.name)}</b><small>${f.esc(meta)}</small><small>${f.esc(placeAddress(r))}</small>
      ${r.status || v ? `<small class="st">${r.status ? `<em class="${r.status.open ? 'op' : 'cl'}">${f.esc(r.status.text)}</em>` : ''}${v ? `<em class="hv">${v} past trip${v > 1 ? 's' : ''}</em>` : ''}</small>` : ''}</span>
    <span class="dm num">${r.distM != null ? f.dist(r.distM) : ''}</span></button>`;
}

export function routeTemplateControl(template) {
  return `<button class="ghost" data-act="save-route">${template?'Edit saved route · '+f.esc(template.name):'Save custom route'}</button>`;
}
export function savedRouteRows(routes=[]) {
  return routes.length ? `<div class="note">Saved routes</div>${routes.map(r=>`<button class="res" data-saved-route="${f.esc(r.id)}"><span class="ic theme-violet">${icon('')}</span><span class="tx"><b>${f.esc(r.name)}</b><small>${r.roundTrip?'Round trip · ':''}${r.stops.length} stop${r.stops.length===1?'':'s'} · ${f.esc(r.dest.name)}</small></span></button>`).join('')}` : '';
}
export function discoveryCategories(cats=[]) {
  const priority=['fuel','coffee','restaurant','parking'];
  const quick=priority.flatMap(id=>cats.filter(c=>c.id===id));
  const other=cats.filter(c=>!priority.includes(c.id));
  const chip=c=>`<button class="chipbtn" data-cat="${f.esc(c.id)}">${icon(c.id)}${f.esc(c.chip)}</button>`;
  return cats.length?`<section class="discover-places" aria-label="Find places nearby"><div class="note">Find nearby</div><div class="chips">${quick.map(chip).join('')}</div>${other.length?`<details class="discovery-more"><summary>More categories</summary><div class="chips">${other.map(chip).join('')}</div></details>`:''}</section>`:'';
}
export const privacyDetails = () => `<details class="map-privacy"><summary>Privacy &amp; map data</summary><p>RoadLog keeps saved places and trip history in this browser. Search terms and locations are sent to map and routing services when needed. Results are not sponsored; mapped places and hours may be incomplete. No verified business ratings are available.</p></details>`;
export function searchHome({cats, saved, recent, gpsOff, manual, tripsAt, savedRoutes=[]}) {
  const place = p => `<button class="res" data-place="${f.esc(JSON.stringify({id:p.id || '',originalName:p.originalName || p.name,name: p.name, sub: p.sub || '', hasStreet: p.hasStreet === true, lat: p.lat, lon: p.lon, category: p.category || ''}))}"><span class="ic">${p.star ? starIcon(true) : clockIcon}</span><span class="tx"><b>${f.esc(p.name)}</b><small>${f.esc(placeAddress(p))}</small>${tripsAt(p) ? `<small class="st"><em class="hv">${tripsAt(p)} past trip${tripsAt(p) > 1 ? 's' : ''}</em></small>` : ''}</span></button>`;
  return `<button class="res savehere" data-act="savehere"><span class="ic theme-violet">${starIcon(true)}</span><span class="tx"><b>Save current location</b><small>${gpsOff?'Save map center instead':'Give this spot a custom name'}</small></span></button>
    ${gpsOff ? `<div class="note">${manual ? 'Searching from the point you picked.' : 'Location is off, so searches use the map center. Long-press the map to set where you are.'}</div>` : ''}
    ${savedRouteRows(savedRoutes)}${saved.length ? `<div class="note">Saved</div>${saved.map(p => place({...p, star: true})).join('')}` : ''}
    ${recent.length ? `<div class="note">Recent</div>${recent.map(place).join('')}` : ''}
    ${discoveryCategories(cats)}${privacyDetails()}
    ${!saved.length && !recent.length && !savedRoutes.length ? '<div class="note">Search for a business, a type of place like "gas", or an address.</div>' : ''}`;
}

export function searchLive({q, cats, saved=[], items, loading, error, more, source, visits, savedRoutes=[]}) {
  return `${savedRouteRows(savedRoutes)}${saved.map(p=>`<button class="res" data-place="${f.esc(JSON.stringify(p))}"><span class="ic theme-violet">${starIcon(true)}</span><span class="tx"><b>${f.esc(p.name)}</b><small>${f.esc(placeAddress(p))}</small></span></button>`).join('')}${cats.map(c => `<button class="res" data-cat="${c.id}"><span class="ic">${icon(c.id)}</span><span class="tx"><b>${f.esc(c.label)}</b><small>Nearby, closest first</small></span></button>`).join('')}
    ${items.map((r, i) => resultRow(r, i, visits)).join('')}
    ${loading ? `<div class="note load"><span class="spin"></span>${items.length ? 'Finding more nearby…' : 'Searching…'}</div>` : ''}
    ${!loading && error && !items.length ? '<div class="note">Search isn\'t reachable right now. <button class="link" data-act="retry">Try again</button></div>' : ''}
    ${!loading && !error && !items.length && !cats.length && !saved.length && !savedRoutes.length ? `<div class="note">No places found for "${f.esc(q)}". Try a different spelling, or add a city.</div>` : ''}
    ${more && !loading ? `<button class="res all" data-act="all"><span class="ic">${icon('', '#13665f')}</span><span class="tx"><b>Show all on the map</b><small>${f.esc(source)}</small></span></button>` : ''}`;
}

export function searchList({q, intent, items, loading, error, poiError, source, radiusKm, wider, visits, sel}) {
  const title = intent?.kind === 'category' ? intent.cat.label : `"${f.esc(q)}"`;
  const mi = km => (km * 0.621371 < 10 ? (km * 0.621371).toFixed(1) : Math.round(km * 0.621371)) + ' mi';
  return `<button class="grab" type="button" aria-label="Swipe up to expand or down to collapse"></button><div class="head"><div><h2>${title}</h2><p class="sub">${f.esc(source)}${intent?.kind !== 'address' && !loading && !poiError && items.length ? ` · within ${mi(radiusKm)}` : ''}</p></div>${closeBtn}</div>
    <div class="reslist">${items.map((r, i) => resultRow(r, i, visits).replace('class="res"', `class="res${i === sel ? ' sel' : ''}"`)).join('')}</div>
    ${loading ? '<div class="note load"><span class="spin"></span>Searching nearby…</div>' : ''}
    ${!loading && error && !items.length ? `<p class="muted">${intent?.kind === 'category' ? 'The nearby-places service isn\'t answering right now.' : 'Search isn\'t reachable right now.'}</p><div class="btns"><button class="ghost small" data-act="retry">Try again</button></div>` : ''}
    ${!loading && !error && !items.length ? `<p class="muted" style="margin-top:10px">Nothing found ${intent?.kind === 'category' ? 'nearby' : 'for this search'}.</p>` : ''}
    ${!loading && poiError ? '<p class="fine">The nearby-business service didn\'t answer, so these come from address search only.</p>' : ''}
    ${!loading && wider && !poiError && !error ? `<div class="btns"><button class="ghost small" data-act="wider">Search wider (${mi(wider)})</button></div>` : ''}
    ${!loading && items.length ? '<p class="fine">Places, hours and addresses come from OpenStreetMap and can be incomplete. Hours show only when they could be read reliably. No ratings: there is no free, reliable source for them.</p>' : ''}`;
}

// UI role acknowledgement is not proof of being a passenger or safely parked.
// Keep the report control off bottom sheets, and keep the mapped-sign legend
// above it when both are visible. A tall sheet intentionally hides the control.
export function reportFabLayout({driving, sheetHeight=0, viewportHeight, showLegend=false}) {
  if(driving) return {visible:true,bottom:'',legendBottom:''};
  const visible=sheetHeight<viewportHeight*.6;
  return {visible,bottom:sheetHeight>0?(sheetHeight+14)+'px':'',
    legendBottom:showLegend?(sheetHeight+(visible?72:12))+'px':''};
}
export function reportInteractionMode(drive, fix) {
  if (drive?.demo) return 'demo';
  return drive || (Number.isFinite(fix?.speed) && fix.speed >= 1) ? 'passenger' : 'parked-or-passenger';
}
export function reportCanCommit({mode, acknowledgedMode, acknowledged, selected}) {
  return (mode === 'passenger' || mode === 'parked-or-passenger') &&
    mode === acknowledgedMode && acknowledged === true && typeof selected === 'string' && selected.length > 0;
}

// Appearance is a presentation preference, not a navigation or location setting.
export const THEME_KEY = 'roadlog.appearance.v1';
export function normalizeTheme(value) { return ['auto','day','night'].includes(value) ? value : 'auto'; }
export function resolveTheme(value, hour = new Date().getHours()) {
  const mode=normalizeTheme(value);
  return mode==='auto' ? (Number.isFinite(hour)&&(hour<7||hour>=19)?'night':'day') : mode;
}
export function readTheme(storage) {
  try { return normalizeTheme(storage.getItem(THEME_KEY)); } catch { return 'auto'; }
}
// Driving view (Settings): the flat 2D map or the tilted, heading-up 3D map.
export const VIEW_KEY = 'roadlog.view.v1';
export function normalizeView(value) { return value === '3d' ? '3d' : '2d'; }
export function readView(storage) {
  try { return normalizeView(storage.getItem(VIEW_KEY)); } catch { return '2d'; }
}
export function saveView(value, storage) {
  const v=normalizeView(value);
  try { storage.setItem(VIEW_KEY,v); } catch {}
  return v;
}
export function saveTheme(value, storage) {
  const mode=normalizeTheme(value);
  try { storage.setItem(THEME_KEY,mode); } catch {}
  return mode;
}
