// Presentation adapter for Claude's road-info/sign-tracker contract.
// No new queries, route matching, or speed-limit inference.
import {dist, esc} from './format.js';
import {hav} from './geo.js';

const labels={stop:'Stop sign',traffic_signals:'Traffic light',give_way:'Yield sign'};
export function signVisual(type) {
  switch(type) {
    case 'stop': return {label:labels.stop,html:'<span class="road-stop" aria-hidden="true">STOP</span>'};
    case 'traffic_signals': return {label:labels.traffic_signals,html:'<span class="road-signal" aria-hidden="true"><i></i><i></i><i></i></span>'};
    case 'level_crossing': return {label:'Railroad crossing',html:'<svg class="road-crossing" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="12.5" fill="#facc15" stroke="#253044" stroke-width="2"/><path d="M8 8l12 12M20 8L8 20" stroke="#253044" stroke-width="2.5" stroke-linecap="round"/><path d="M6 14h3m10 0h3" stroke="#253044" stroke-width="2"/></svg>'};
    case 'give_way': return {label:labels.give_way,html:'<svg class="road-yield" viewBox="0 0 28 28" aria-hidden="true"><path d="M2 4h24L14 25Z" fill="#fff" stroke="#cb2538" stroke-width="3.4" stroke-linejoin="round"/><text x="14" y="10.5" text-anchor="middle" font-size="5" fill="#a61d30" font-weight="800">YIELD</text></svg>'};
    default: return null;
  }
}
const knownSign = s => !!signVisual(s?.type) && Number.isFinite(s.lat) && Math.abs(s.lat)<=90 && Number.isFinite(s.lon) && Math.abs(s.lon)<=180;
const validFix = p => Number.isFinite(p?.lat) && Math.abs(p.lat)<=90 && Number.isFinite(p?.lon) && Math.abs(p.lon)<=180;
const empty = state => ({limit:null,mapSigns:[],upcoming:[],status:{state,ageMs:null}});
export function roadSignView({road,tracker,fix,state,demo=false,routeMatches=true}) {
  if(demo) return empty('demo');
  if(!road || !validFix(fix) || state?.gps!=='ok' || !routeMatches) return empty('paused');
  const info=road.current(fix,state.routeState);
  const nearby=road.signsNear?.(fix.lat,fix.lon,1000) ?? info?.signs ?? [];
  const byKey=new Map();
  for(const s of nearby) if(knownSign(s)&&hav([fix.lat,fix.lon],[s.lat,s.lon])<=1000) byKey.set(s.type+':'+s.id,s);
  const mapSigns=[...byKey.values()];
  const status=road.status?.(fix) ?? {state:'unavailable',ageMs:null};
  const reliable=state.routeState==='on_route' && Number.isFinite(state.alongM);
  const upcoming=reliable && tracker && typeof road.signsNear==='function'
    ? tracker.ahead(state.alongM,mapSigns,{aheadM:600,behindM:0}).filter(s=>knownSign(s)&&Number.isFinite(s.distM)&&s.distM>=0&&s.distM<=600)
    : [];
  return {mapSigns,limit:reliable && Number.isFinite(info?.limit) ? info.limit : null,upcoming,
    status:!reliable?{state:'paused',ageMs:null}:!tracker?{state:'unavailable',ageMs:null}:status};
}
export function roadSignPanel(view) {
  const status=view?.status||{}, state=status.state;
  const message={demo:'Not available in demo',paused:'Waiting for reliable route and GPS',loading:'Loading map data',retrying:'Road data unavailable · retrying',partial:'Partial map coverage',none:'Map data unavailable',unavailable:'Upcoming-sign data unavailable'}[state] || '';
  const age=Number.isFinite(status.ageMs)&&status.ageMs>=0 ? (status.ageMs<60000?'under 1 min':Math.floor(status.ageMs/60000)+' min') : '';
  const signs=(view?.upcoming||[]).filter(s=>knownSign(s)&&Number.isFinite(s.distM)&&s.distM>=0).sort((a,b)=>a.distM-b.distM).slice(0,3);
  const meta=[message,age?'Local cache '+age+' old':''].filter(Boolean).join(' · ');
  return `<div class="sign-panel-head"><strong>Upcoming mapped signs</strong><span>Not live</span></div>${signs.length?`<ul class="sign-cards">${signs.map(s=>{
    const visual=signVisual(s.type), label=s.type==='stop'&&s.allWay?'All-way stop':visual.label;
    const unknown=s.direction!=='matches';
    return `<li>${visual.html}<div><strong>${esc(label)}</strong><span>${esc(s.distM===0?'At this point':dist(s.distM,true))}</span>${unknown?'<small>Direction unknown</small>':''}${s.type==='level_crossing'&&s.gates===true?'<small>Mapped gates · not live</small>':''}</div></li>`;
  }).join('')}</ul>`:`<p class="sign-empty">${esc(message||'No upcoming mapped signs found')}</p>`}${meta&& (signs.length||age)?`<p class="sign-meta">${esc(meta)}</p>`:''}`;
}
