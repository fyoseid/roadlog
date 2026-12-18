import {openFeedback} from './feedback.js';
// Roadlog: wires the modules together. Screens: search -> preview -> driving -> report; plus trips.
import {createGapEstimator} from './nav/gap.js';
import {createSpeedWatch} from './nav/speeding.js';
import {NAV} from './config.js';
import {hav, compass, pointAt} from './geo.js';
import * as roadInfo from './roadinfo.js';
import {roadSignView,roadSignPanel} from './road-sign-ui.js';
import {installSheetGestures} from './sheets.js';
import * as store from './store.js';
import {destinationStats, timePattern, lifetime, near, predictTrip} from './stats.js';
import * as routing from './routing.js';
import * as provider from './nav/provider.js';
import {createRerouteGate, rerouteDecision} from './reroute.js';
import * as rerouteEngine from './reroute.js';
import {createNavigator} from './nav/progress.js';
import {createSpokenGuidance} from './speech.js';
import {createSession} from './trip.js';
import {createSim} from './sim.js';
import {createDrive3D, canUse3D} from './drive3d.js';
import {initSocial} from './social/panel.js';
import {createMapView, miniMap, loadMarkerSelector, driveMarkerPoint, createDriveCamera, followDriveCamera, createDriveGlide} from './mapview.js';
import {voice} from './voice.js';
import * as ui from './ui.js';
import * as f from './format.js';
import * as search from './search.js';
import {ALONG,corridor,placesAlong,addedTimes} from './nav/along.js';
import {leaveBy,planArrive} from './nav/leaveby.js';
import * as plannerUI from './route-planner-ui.js';
import * as places from './places.js';
import {createReports, reportsAhead, REPORT_TYPES, ageText} from './reports.js';

const $ = id => document.getElementById(id);
const show = (id, on) => {
  $(id).classList.toggle('hide', !on);
  if (id === 'results') {
    $('closeSearch').classList.toggle('hide', !on);
    $('searchBackdrop').classList.toggle('hide', !on);
    $('q').setAttribute('aria-expanded', String(on));
  }
};
const safeStorage = () => { try { return window.localStorage; } catch { return null; } };
let appearance=ui.readTheme(safeStorage());
let appliedAppearance=ui.resolveTheme(appearance);
document.documentElement.dataset.appearance=appliedAppearance;
const mv = createMapView('map',appliedAppearance);
let viewMode=ui.readView(safeStorage());
const social = initSocial({mv, $, toast: (...a) => toast(...a), storage: safeStorage(), getMe: () => me || null, overpass: search.overpass});
const d3 = createDrive3D($('map3d'), {theme: appliedAppearance, insetBottom: () => { const n = $('navbar').getBoundingClientRect(), sb = $('simbar').getBoundingClientRect(); return window.innerHeight - Math.min(n.height ? n.top : window.innerHeight, sb.height ? sb.top : window.innerHeight); }, onUserMove: () => { if (drive) { follow = false; show('recenter', true); } }, onFail: () => {
  document.body.classList.remove('view3d');
  if (drive) { drive.view3d=false; if (drive.cameraPoint) followDriveCamera(mv.map, drive.cameraPoint, drive.camera.zoom); toast('3D map is not available on this device. Showing 2D.'); }
}});
function applyAppearance() {
  const next=ui.resolveTheme(appearance);
  if(next!==appliedAppearance){
    appliedAppearance=next;
    document.documentElement.dataset.appearance=next;
    mv.setTheme(next);
    d3.setTheme(next);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',next==='night'?'#0b0d10':'#0f1419');
  for(const b of $('layersDialog').querySelectorAll('[data-theme-choice]'))b.setAttribute('aria-pressed',String(b.dataset.themeChoice===appearance));
  for(const b of $('layersDialog').querySelectorAll('[data-view-choice]'))b.setAttribute('aria-pressed',String(b.dataset.viewChoice===viewMode));
}
applyAppearance();
setInterval(applyAppearance,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)applyAppearance();});
window.addEventListener('storage',e=>{if(e.key===ui.THEME_KEY||e.key===null){appearance=ui.readTheme(safeStorage());applyAppearance();}});
let markerSelector = null;
loadMarkerSelector(roadInfo).then(select => { markerSelector = select; });
const hudEl = {banner: $('banner'), arrow: $('arrow'), bdist: $('bdist'), binstr: $('binstr'), bthen: $('bthen'), blanes: $('blanes'), spd: $('spd'), nleft: $('nleft'), nsub: $('nsub'), hud2: $('hud2')};

let me = null;
const freshMe = () => me && Number.isFinite(me.t) && Date.now()-me.t>=-1000 && Date.now()-me.t< NAV.gpsLostS*1000 && me.acc>=0 && me.acc<=NAV.weakAccuracyM ? me : null;          // latest real GPS position
let dest = null, route = null, routeOrigin = null, routeSet = null, routeSel = 0, routeReq = null;
let planner = null;
let plannedStops = [], addingStop = false, activeRouteTemplate = null;
let plannedRoundTrip=false, plannedOrigin=null;
const supportsPlans=typeof routing.planRoutes==='function'&&typeof routing.roundTripPlan==='function'&&typeof routing.reversePlan==='function';
const oneWayTrips=kind=>store.byKind(kind).filter(t=>!t.roundTrip);
const supportsStops = typeof rerouteEngine.remainingStops === 'function';
const supportsAvoid = Array.isArray(provider.AVOID_TYPES);
let plannedAvoid = supportsAvoid ? ui.readAvoid() : [];
let drive = null;       // the trip in progress
let driveStop=null;
/* ---------- hazard and police reports (Phase 3D, on this phone only) ---------- */
const reports = createReports();
function drawReports() {
  mv.setReports(reports.active().map(r => ({...r, icon: REPORT_TYPES[r.type].icon, title: REPORT_TYPES[r.type].label + ' · reported ' + ageText(r) + ' · unverified'})), openReportCard);
}
function reportPosition() {
  if (freshMe()) return {lat: me.lat, lon: me.lon, heading: me.heading ?? null, where: 'at your location'};
  const c = mv.map.getCenter(); return {lat: c.lat, lon: c.lng, heading: null, where: 'at the center of the map (no GPS)'};
}
// Require a fresh, non-persistent role acknowledgement for each report/vote.
// Navigation or movement requires a passenger, not a driver stopped in traffic.
const reportMode = () => ui.reportInteractionMode(drive, freshMe());
let pendingReport = null, cardId = null;
function closeReportDialogs() {
  pendingReport = null; cardId = null;
  for (const id of ['reportDialog', 'reportCard']) { const d = $(id); if (d.open) d.close(); }
}
function setReportMode(d) {
  const mode = reportMode();
  if (d.dataset.reportMode !== mode) {
    d.dataset.reportMode = mode;
    d.querySelector('.report-parked').checked = false;
    d.querySelector('.report-ack-text').textContent = mode === 'passenger'
      ? "I'm a passenger, not the driver."
      : 'I am safely parked or a passenger.';
  }
  return mode;
}
function requireReportSafe() {
  if (reportMode() !== 'demo') return true;
  closeReportDialogs(); toast('End the demo to edit real reports.'); return false;
}
function syncReportSafety() {
  if (reportMode() === 'demo') { closeReportDialogs(); return; }
  if ($('reportDialog').open) { setReportMode($('reportDialog')); refreshReportConfirm(); }
  if ($('reportCard').open) { setReportMode($('reportCard')); refreshVoteConfirm(); }
}
function refreshReportConfirm() {
  const d = $('reportDialog');
  d.querySelector('[data-report-submit]').disabled = !ui.reportCanCommit({mode:reportMode(), acknowledgedMode:d.dataset.reportMode, acknowledged:d.querySelector('.report-parked').checked, selected:pendingReport?.type});
}
function openReportDialog() {
  if (!requireReportSafe()) return;
  const d = $('reportDialog'), pos = reportPosition();
  pendingReport = {pos, type:null}; // freeze and display the point selected at opening
  d.querySelector('.report-grid').innerHTML = Object.entries(REPORT_TYPES).map(([k, t]) => `<button type="button" data-report="${k}" aria-pressed="false"><span aria-hidden="true">${t.icon}</span>${t.label}</button>`).join('');
  d.querySelector('.report-where').textContent = 'Pin ' + pos.where + ' · ' + pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5);
  d.dataset.reportMode = ''; setReportMode(d);
  refreshReportConfirm();
  d.showModal();
}
function openReportCard(id) {
  if (!requireReportSafe()) return;
  const r = reports.get(id); if (!r) { drawReports(); return; }
  cardId = id; const c = $('reportCard');
  c.querySelector('h2').textContent = REPORT_TYPES[r.type].icon + ' ' + REPORT_TYPES[r.type].label;
  c.querySelector('.report-meta').textContent = 'Reported ' + ageText(r) + (r.confirms ? ' · local confirmations ' + r.confirms : '') + ' · unverified · this phone only';
  c.dataset.reportMode = ''; setReportMode(c); refreshVoteConfirm();
  c.showModal();
}
$('reportfab').addEventListener('click', openReportDialog);
$('reportDialog').addEventListener('change', refreshReportConfirm);
$('reportDialog').addEventListener('close', () => { if (!$('reportDialog').open) pendingReport = null; });
$('reportCard').addEventListener('close', () => { if (!$('reportCard').open) cardId = null; });
$('reportDialog').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = $('reportDialog');
  if (b.dataset.reportClose !== undefined) { d.close(); return; }
  if (!d.open || !requireReportSafe() || !pendingReport) return;
  const type = b.dataset.report;
  if (type && Object.hasOwn(REPORT_TYPES, type)) {
    pendingReport.type = type;
    for (const option of d.querySelectorAll('[data-report]')) option.setAttribute('aria-pressed', String(option === b));
    refreshReportConfirm();
    return;
  }
  if (b.dataset.reportSubmit === undefined || !ui.reportCanCommit({mode:reportMode(), acknowledgedMode:d.dataset.reportMode, acknowledged:d.querySelector('.report-parked').checked, selected:pendingReport.type})) return;
  const {type: selected, pos} = pendingReport;
  const res = reports.add({type:selected, ...pos});
  closeReportDialogs();
  if (!res.ok) { toast(res.code === 'too_soon' ? 'Please wait a few seconds between reports.' : 'Could not place the report.'); return; }
  const saved = reports.get(res.report.id);
  if (!saved || saved.confirmedAt !== res.report.confirmedAt || saved.confirms !== res.report.confirms) { toast('Could not verify saving the report on this phone.'); drawReports(); return; }
  toast(res.merged ? REPORT_TYPES[selected].label + ' · local confirmation saved.' : REPORT_TYPES[selected].label + ' · saved on this phone only.');
  drawReports();
});
function refreshVoteConfirm() {
  const c = $('reportCard');
  for (const b of c.querySelectorAll('[data-vote]')) b.disabled = !ui.reportCanCommit({mode:reportMode(), acknowledgedMode:c.dataset.reportMode, acknowledged:c.querySelector('.report-parked').checked, selected:cardId});
}
$('reportCard').addEventListener('change', refreshVoteConfirm);
$('reportCard').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const c = $('reportCard');
  if (b.dataset.reportClose !== undefined) { c.close(); return; }
  if (!c.open || !requireReportSafe() || !ui.reportCanCommit({mode:reportMode(), acknowledgedMode:c.dataset.reportMode, acknowledged:c.querySelector('.report-parked').checked, selected:cardId})) return;
  if (b.dataset.vote === 'still') {
    const r = reports.stillThere(cardId); toast(r ? 'Local confirmation recorded.' : 'Report has expired.');
  } else if (b.dataset.vote === 'gone') {
    const r = reports.notThere(cardId); toast(!r ? 'Report has expired.' : r.removed ? 'Report removed.' : 'Local update noted.');
  } else return;
  closeReportDialogs(); drawReports();
});
setInterval(drawReports, 60000);
// Map symbol filters (3A): remembered on this phone.
const LAYERS_KEY = 'roadlog.mapLayers.v1';
function loadLayers() { try { return {signs: true, reports: true, ...JSON.parse(localStorage.getItem(LAYERS_KEY) || '{}')}; } catch { return {signs: true, reports: true}; } }
function applyLayers() {
  const v = loadLayers();
  for (const k of ['signs', 'reports']) { mv.setLayerVisible(k, v[k] !== false); const b = $('layersDialog').querySelector(`[data-layer="${k}"]`); if (b) b.setAttribute('aria-pressed', String(v[k] !== false)); }
}
$('layersbtn').addEventListener('click', () => { applyLayers(); applyAppearance(); social.renderSettings(); $('layersDialog').showModal(); });
$('layersDialog').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.reportClose !== undefined) { $('layersDialog').close(); return; }
  if(b.dataset.themeChoice){appearance=ui.saveTheme(b.dataset.themeChoice,safeStorage());applyAppearance();return;}
  if(b.dataset.viewChoice){viewMode=ui.saveView(b.dataset.viewChoice,safeStorage());applyAppearance();if(viewMode==='3d'&&!canUse3D())toast('3D needs WebGL, which this browser does not offer. Drives will use 2D.');return;}
  const k = b.dataset.layer; if (!k) return;
  const v = loadLayers(); v[k] = !(v[k] !== false);
  try { localStorage.setItem(LAYERS_KEY, JSON.stringify(v)); } catch {}
  applyLayers();
});
applyLayers();
setTimeout(drawReports, 0);
// While driving: one heads-up per report on the route ahead (visual + short voice line).
function checkReportsAhead(d, st) {
  if (!d || !Number.isFinite(st?.alongM) || st.gps !== 'ok') return;
  d.reportAlerted ??= new Set();
  for (const {report, aheadM} of reportsAhead(d.route, st.alongM, reports.active(), {maxM: 800})) {
    if (d.reportAlerted.has(report.id)) continue;
    d.reportAlerted.add(report.id);
    const t = REPORT_TYPES[report.type];
    toast(t.icon + ' ' + t.label + ' reported ahead · ' + routing.spokenDist(aheadM) + ' · unverified', 6000);
    voice.say(t.label + ' reported ahead');
    break; // one at a time
  }
}
let addressReq = null, routeError = null;
let follow = true, gpsDenied = false, firstFix = true, wakeLock = null, mini = null, histKind = 'real';

let toastT;
function toast(msg, ms = 3500) { const t = $('toast'); t.textContent = msg; t.classList.remove('hide'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hide'), ms); }
let sheetOpen = null;
function sheet(id, {layout=true}={}) { if(id!=='preview')resetPlanner(); if(id!==sheetOpen) { if(id) $(id).classList.remove('expanded','collapsed'); sheetOpen=id; } for (const s of ['preview', 'trips', 'report', 'list']) show(s, s === id); if (id !== 'list') show('areabtn', false); if(layout)placeFabs(); }
function placeFabs() {
  syncDriveStop();
  syncReportSafety();
  const open = ['preview', 'trips', 'report', 'list'].find(s => !$(s).classList.contains('hide'));
  const h = open ? $(open).offsetHeight : 0;
  show('fabs', !drive && h < innerHeight * 0.6); // a tall sheet covers the buttons, so hide them
  $('fabs').style.bottom = open ? (h + 14) + 'px' : '';
  const showLegend=open==='preview' && !!route?.routeSigns?.length && h<innerHeight*.65;
  const reportLayout=ui.reportFabLayout({driving:!!drive,sheetHeight:h,viewportHeight:innerHeight,showLegend});
  show('reportfab',reportLayout.visible);
  $('reportfab').style.bottom=reportLayout.bottom;
  if(drive) {
    $('road-sign-legend').style.bottom='';
    const navH=$('navbar').offsetHeight;
    document.documentElement.style.setProperty('--nav-h',navH+'px');
    const bannerH=$('banner').offsetHeight;
    $('compass').style.top='calc(var(--sat) + '+(bannerH+24)+'px)';
  } else {
    $('compass').style.top='calc(var(--sat) + 84px)';
    show('road-sign-legend',showLegend);
    $('road-sign-legend').style.bottom=reportLayout.legendBottom;
  }
}
window.addEventListener('resize', placeFabs);
const sheets=['preview','trips','report','list'].map($);
installSheetGestures(sheets,placeFabs);
// Planner results, fonts and traffic text can resize a sheet without a window resize.
if(typeof ResizeObserver==='function'){
  const observer=new ResizeObserver(()=>{if(sheetOpen&&!drive)placeFabs();});
  for(const el of sheets)observer.observe(el);
}

/* ---------- Upcoming turns: display only; navigation engine remains authoritative ---------- */
let turnsOpen=false, renderedTurnList='';
function setTurnsOpen(on) {
  turnsOpen=Boolean(on && drive);
  show('turnPanel',turnsOpen);
  $('turnToggle').setAttribute('aria-expanded',String(turnsOpen));
  if(turnsOpen) refreshTurns(drive,drive.latestState,drive.model);
  else {$('turnRows').innerHTML='';renderedTurnList='';}
  placeFabs();
}
function refreshTurns(d,st,model) {
  if(!turnsOpen||!d)return;
  const html=ui.upcomingTurns(d.route,st,model,d.destination?.name);
  if(html!==renderedTurnList){$('turnRows').innerHTML=html;renderedTurnList=html;}
}
$('turnToggle').addEventListener('click',()=>setTurnsOpen(!turnsOpen));
document.addEventListener('click',e=>{if(turnsOpen&&!$('banner').contains(e.target))setTurnsOpen(false);},true);
document.addEventListener('keydown',e=>{if(turnsOpen&&e.key==='Escape'){e.preventDefault();setTurnsOpen(false);$('turnToggle').focus();}});

/* ---------- GPS ---------- */
function startGps() {
  if (!('geolocation' in navigator)) { gpsDenied = true; return; }
  navigator.geolocation.watchPosition(pos => {
    const c = pos.coords;
    const fix = {lat: c.latitude, lon: c.longitude, acc: c.accuracy, speed: c.speed, heading: c.heading, t: pos.timestamp || Date.now()};
    const valid=Number.isFinite(fix.lat)&&Number.isFinite(fix.lon)&&Math.abs(fix.lat)<=90&&Math.abs(fix.lon)<=180&&Number.isFinite(fix.t);
    if(valid && (!me || fix.t>me.t)) { me=fix; manual=null; syncReportSafety(); }
    if(valid) social.fix(fix);
    if(!valid && !drive)return;
    if (drive && !drive.demo) return onDriveFix(fix);
    if (drive) return; // demo owns the car icon
    if(!freshMe() || fix!==me)return;
    mv.setMe([fix.lat, fix.lon], fix.acc);
    updateCompass(fix);
    if(dest && route && plannedOrigin && sheetOpen==='preview'){const nowAtStart=ui.atPlannedStart(plannedOrigin,fix);if(nowAtStart!==routeOrigin.real||!routeOrigin.gpsAvailable){routeOrigin.real=nowAtStart;routeOrigin.gpsAvailable=true;renderPreview();}}
    if(dest && route && !plannedOrigin && !routeOrigin?.real && sheetOpen==='preview' && !routeOrigin.gpsNotice){routeOrigin.gpsNotice=true;renderPreview();}
    if (firstFix && !dest) { mv.map.setView([fix.lat, fix.lon], 15); firstFix = false; }
  }, err => { if (err.code === 1) { gpsDenied = true; toast('Location is off. You can still plan routes and try a demo drive.', 5000); } },
  {enableHighAccuracy: true, maximumAge: 1000, timeout: 20000});
}

/* ---------- search: nearby-first, as you type ---------- */
let manual = null;          // a start point picked on the map when location is off
let S = {q: '', items: [], mode: 'live', idx: 0, ctl: null, center: null};
const searchLifecycle=search.createSearchLifecycle();
function cancelSearch(){searchLifecycle.cancel();}
const q = $('q');
const addrCache = new Map();

function searchCenter() {
  if (freshMe()) return {ll: [me.lat, me.lon], source: 'gps'};
  if (manual) return {ll: [manual.lat, manual.lon], source: 'manual'};
  const c = mv.map.getCenter(); return {ll: [c.lat, c.lng], source: 'map'};
}
const sourceText = s => s === 'gps' ? 'Near your location' : s === 'manual' ? 'Near the point you picked on the map' : s === 'area' ? 'Near this map area' : 'Near the map center (location is off, so distances aren\'t from you)';

function dismissSearch() {
  cancelSearch();
  show('results', false);
  q.blur();
}
// Capture taps even when the map library stops click propagation.
document.addEventListener('click', e => {
  if ($('results').classList.contains('hide') || $('top').contains(e.target)) return;
  if (!$('saveDialog').classList.contains('hide')) return;
  dismissSearch();
}, true);
$('closeSearch').addEventListener('click', dismissSearch);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('results').classList.contains('hide') && $('saveDialog').classList.contains('hide')) {
    e.preventDefault();
    dismissSearch();
  }
});
q.addEventListener('focus', () => {
  const v = q.value.trim();
  if (v.length < 2) home(v);
  else if (S.q !== v || S.mode !== 'live' || (S.loading && !searchLifecycle.isCurrent(S.ctl))) runSearch(v, 'live');
  else liveRender();
});
q.addEventListener('input', () => {
  const v = q.value.trim(); show('clear', v.length > 0);
  if (v.length < 2) return home(v);
  searchLifecycle.defer(() => runSearch(v, 'live'),350);
  S = {q: v, items: [], loading: true, error: '', mode: 'live', idx: 0, ctl:null};
  liveRender();
});
q.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing) { const v=q.value.trim(); if(v){e.preventDefault();openList(v);} }
});
$('clear').addEventListener('click', () => {
  q.value = ''; show('clear', false); cancelSearch(); S = {q: '', items: [], mode: 'live', idx: 0};
  mv.clearResults(); if (!drive) clearRoute(); q.focus(); home();
});

// The old list and map markers refer to the previous search's items.
// Don't expose them underneath a new live search after replacing S.
function closeListForLiveSearch(){if(sheetOpen==='list'){mv.clearResults();sheet(null);}}
function home(filter = '') {
  cancelSearch();closeListForLiveSearch();S={q:filter,items:[],mode:'live',idx:0,ctl:null,loading:false};
  const past = (lifetime(oneWayTrips('real'))?.groups || []).map(g => { const t = g.trips.reduce((a, b) => b.arrivedAt > a.arrivedAt ? b : a); return {...g.dest, at: t.arrivedAt, trips: g.trips.length}; });
  const rec = [...places.recent(), ...past].sort((a, b) => b.at - a.at).filter((p, i, a) => a.findIndex(x => hav([x.lat, x.lon], [p.lat, p.lon]) < 150) === i);
  const match = p => !filter || p.name.toLowerCase().includes(filter.toLowerCase());
  $('results').innerHTML = ui.searchHome({cats: search.CATEGORIES, savedRoutes: supportsStops?places.savedRoutes().filter(match):[], saved: places.saved().filter(match), recent: rec.filter(match).slice(0, 6), gpsOff: !freshMe(), manual: !!manual, center: searchCenter().ll, tripsAt: p => destinationStats(oneWayTrips('real'), p.lat, p.lon)?.visits || 0});
  show('results', true);
}
function liveRender() {
  closeListForLiveSearch();
  const cats = search.suggestCategories(S.q);
  const saved=places.saved().filter(p=>search.norm(p.name).includes(search.norm(S.q))).slice(0,8);
  $('results').innerHTML = ui.searchLive({q: S.q, cats, saved, savedRoutes:supportsStops?places.savedRoutes().filter(r=>search.norm(r.name).includes(search.norm(S.q))):[], items: S.items.slice(0, 8), loading: S.loading, error: S.error, more: S.items.length > 0, source: sourceText(S.center?.source || searchCenter().source), visits: visitsFor});
  show('results', true);
}
const visitsFor = r => destinationStats(oneWayTrips('real'), r.lat, r.lon)?.visits || 0;

async function runSearch(v, mode, idx = 0, centerOverride) {
  const ctl = searchLifecycle.begin();
  const center = centerOverride || searchCenter();
  const intent = search.intentOf(v);
  S = {q: v, intent, items: [], mode, idx, ctl, center, loading: true, error: ''};
  const radii = search.radiiFor(intent.kind);
  const draw = () => { if (!searchLifecycle.isCurrent(ctl)) return; S.items = S.items.map(r => search.withStatus(r)); mode === 'list' ? listRender() : liveRender(); };
  draw();
  try {
    if (intent.kind === 'category') {
      let items = [];
      // start close, widen until there are enough places
      for (; idx < radii.length; idx++) { items = await search.searchCategory(intent.cat, center.ll, radii[idx], ctl.signal, mode==='list'); if(!searchLifecycle.isCurrent(ctl))return; if (items.length >= 6) break; }
      S.idx = Math.min(idx, radii.length - 1); S.items = items.slice(0, 60);
    } else {
      const [near, wide] = await Promise.allSettled([
        search.searchPhoton(v, center.ll, {bboxKm: 40, signal: ctl.signal}),
        search.searchPhoton(v, center.ll, {signal: ctl.signal}),
      ]);
      if (!searchLifecycle.isCurrent(ctl)) return;
      let photon = [...(near.value || []), ...(wide.value || [])];
      if(intent.kind==='address' && mode==='list' && (!photon.length || !photon.some(r=>r.hasStreet))) {
        try { photon=[...photon,...await search.searchAddressFallback(v,center.ll,ctl.signal)]; } catch {}
      }
      if(!searchLifecycle.isCurrent(ctl))return;
      S.items = search.rank(photon, intent.text, intent.kind);
      if (!photon.length && near.status === 'rejected' && wide.status === 'rejected') S.error = 'search';
      if (intent.kind === 'text') {
        // business names: look for real branches around the center, widening if needed
        S.loading = true; draw();
        if (mode === 'live' && !await searchLifecycle.wait(ctl,500)) return;
        if (!searchLifecycle.isCurrent(ctl)) return;
        let pois = [];
        try {
          for (; idx < radii.length; idx++) { pois = await search.searchNamesNearby(intent.text, center.ll, radii[idx], ctl.signal); if(!searchLifecycle.isCurrent(ctl))return; if (pois.length >= 3) break; }
          S.idx = Math.min(idx, radii.length - 1);
          if (pois.length) S.error = '';
        } catch (e) { if (!searchLifecycle.isCurrent(ctl)) return; S.poiError = true; }
        S.items = search.rank([...pois, ...photon], intent.text, intent.kind);
      }
    }
  } catch (e) {
    if (!searchLifecycle.isCurrent(ctl)) return;
    S.error = 'search';
  }
  if (!searchLifecycle.isCurrent(ctl)) return;
  S.loading = false;
  draw();
  if (mode === 'list') showMarkers(true);
  fillAddresses(ctl);
}
// some businesses have no address in OpenStreetMap: look one up for the first few
async function fillAddresses(ctl) {
  for (const r of S.items.slice(0, 8)) {
    if (!searchLifecycle.isCurrent(ctl)) return;
    if (r.hasStreet) continue;
    if (addrCache.has(r.id)) { r.address = addrCache.get(r.id); r.hasStreet=true; continue; }
    try { const address = await search.reverse(r, ctl.signal); if(address&&searchLifecycle.isCurrent(ctl)){r.address=address;r.hasStreet=true;addrCache.set(r.id,address);} } catch {}
  }
  if (searchLifecycle.isCurrent(ctl)) (S.mode === 'list' ? listRender() : liveRender());
}

function openList(v) {
  cancelSearch();show('results', false); q.blur();
  if (S.q === v && S.items.length && !S.loading && (S.intent?.kind!=='address' || S.items.some(r=>r.hasStreet))) { S.mode = 'list'; listRender(); showMarkers(true); }
  else runSearch(v, 'list');
  sheet('list');
}
function listRender() {
  const radii = search.radiiFor(S.intent?.kind);
  $('list').innerHTML = ui.searchList({q: S.q, intent: S.intent, items: S.items, loading: S.loading, error: S.error, poiError: S.poiError,
    source: sourceText(S.center?.source), radiusKm: radii[S.idx] / 1000, wider: S.idx < radii.length - 1 ? radii[S.idx + 1] / 1000 : 0, visits: visitsFor, sel: S.sel});
  sheet('list');
}
function showMarkers(fit) {
  mv.showResults(S.items.slice(0, 40), i => pick(i, 'map'));
  if (fit && S.items.length) mv.fitResults(S.items.slice(0, 12).concat(S.center ? [{lat: S.center.ll[0], lon: S.center.ll[1]}] : []), 80, $('list').offsetHeight + 20);
  S.movedFrom = mv.map.getCenter();
}
function pick(i, from) {
  const r = S.items[i]; if (!r) return;
  cancelSearch();
  S.sel = i; mv.highlight(i);
  show('results', false); q.blur(); q.value = r.name; show('clear', true);
  chooseDest({id:r.id, name: r.name, sub: r.address, hasStreet:r.hasStreet, lat: r.lat, lon: r.lon, category: r.category, status: r.status, distM: r.distM, fromList: S.mode === 'list' || from === 'map'});
}
$('results').addEventListener('click', e => {
  const b = e.target.closest('[data-pick],[data-cat],[data-place],[data-saved-route],[data-act]'); if (!b) return;
  if (b.dataset.savedRoute && supportsStops && !drive) {
    const template=places.getSavedRoute(b.dataset.savedRoute);
    if(!template){toast('Saved route is unavailable');return home();}
    activeRouteTemplate=template;
    plannedStops=template.stops.map(p=>p.slice());
    plannedRoundTrip=supportsPlans&&template.roundTrip===true;plannedOrigin=null;
    plannedAvoid=supportsAvoid?places.templateAvoid(template,ui.readAvoid()):[];
    dismissSearch();mv.clearResults();q.value=template.dest.name;show('clear',true);
    return chooseDest({...template.dest},true);
  }
  if (b.dataset.pick != null) return pick(+b.dataset.pick, 'live');
  if (b.dataset.cat) { const c = search.CATEGORIES.find(c => c.id === b.dataset.cat); q.value = c.label; show('clear', true); return openList(c.label); }
  if (b.dataset.place) { const p = JSON.parse(b.dataset.place); show('results', false); q.blur(); q.value = p.name; show('clear', true); mv.clearResults(); return chooseDest(p); }
  if (b.dataset.act === 'savehere') openSaveHere();
  if (b.dataset.act === 'all') openList(S.q);
  if (b.dataset.act === 'retry') runSearch(S.q, 'live');
});
$('list').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.pick != null) pick(+b.dataset.pick, 'list');
  if (b.dataset.act === 'close') { cancelSearch(); mv.clearResults(); sheet(null); S.mode = 'live'; }
  if (b.dataset.act === 'wider') runSearch(S.q, 'list', S.idx + 1, S.center);
  if (b.dataset.act === 'retry') runSearch(S.q, 'list', S.idx, S.center);
  if (b.dataset.act === 'area') { const c = mv.map.getCenter(); show('areabtn', false); runSearch(S.q, 'list', 0, {ll: [c.lat, c.lng], source: me && hav([me.lat, me.lon], [c.lat, c.lng]) < 300 ? 'gps' : 'area'}); }
});
// moved the map away from the results? offer to search there
mv.map.on('moveend', () => {
  if (!S.movedFrom || $('list').classList.contains('hide') || drive) return show('areabtn', false);
  const c = mv.map.getCenter(), w = mv.map.getBounds().getEast() - mv.map.getBounds().getWest();
  show('areabtn', Math.abs(c.lng - S.movedFrom.lng) > w / 4 || Math.abs(c.lat - S.movedFrom.lat) > w / 5);
});
$('areabtn').addEventListener('click', () => { const c = mv.map.getCenter(); show('areabtn', false); runSearch(S.q, 'list', 0, {ll: [c.lat, c.lng], source: 'area'}); sheet('list'); });
// location off: long-press (or right-click) the map to say where you are
mv.map.on('click', e=> {
  if(!addingStop||drive||!dest||sheetOpen!=='preview'||plannedStops.length>=(plannedRoundTrip?7:8))return;
  plannedStops=ui.editStops(plannedStops,'add',null,[e.latlng.lat,e.latlng.lng]);
  chooseDest(dest,true);
});
mv.map.on('contextmenu', e => {
  if (drive || addingStop) return;
  if(freshMe()) {
    cancelSearch(); show('results',false); q.blur();
    chooseDest({name:'Dropped pin',sub:'',lat:e.latlng.lat,lon:e.latlng.lng,hasStreet:false});
    return;
  }
  manual = {lat: e.latlng.lat, lon: e.latlng.lng};
  mv.setMe([manual.lat, manual.lon], 25);
  toast('Searches will start from here. Turn on location for live navigation.', 4000);
});

/* ---------- preview: route estimate + destination intelligence ---------- */
function startPoint() {
  if (freshMe()) return {ll: [me.lat, me.lon], real: true, name:'Your location'};
  if (manual) return {ll: [manual.lat, manual.lon], real: false, manual: true, name:'Picked start'};
  return {ll: [mv.map.getCenter().lat, mv.map.getCenter().lng], real: false, name:'Map center'};
}
function renderPreview(extra = {}) {
  const sp = routeOrigin || startPoint();
  const realTrips=oneWayTrips('real');
  const hist = destinationStats(realTrips, dest.lat, dest.lon);
  const prediction=route&&!plannedRoundTrip?predictTrip(realTrips,dest.lat,dest.lon,new Date(),route.durationS):null;
  const demoHere = oneWayTrips('demo').filter(t => near(t, dest.lat, dest.lon)).length;
  const from = freshMe() ? hav([me.lat, me.lon], [dest.lat, dest.lon]) : null;
  $('preview').innerHTML = ui.preview({dest, route, routes: routeSet?.routes || [], sel: routeSel, startReal: plannedOrigin?ui.atPlannedStart(sp,freshMe()):sp.real || !!freshMe(), hist, pattern: timePattern(hist), prediction, trafficAgeMs:ui.trafficDataAge(route,null,routeSet?.requestedAt), demoHere, saved: places.isSaved(dest), fromM: from,
    gpsNote: plannedOrigin&&!ui.atPlannedStart(sp,freshMe()) ? (freshMe()?'Start navigation when you are near the planned start, or use your current location as the start.':'Turn on location and move near the planned start to navigate.') : sp.real ? '' : sp.manual ? 'This route starts from the point you picked. Turn on location to navigate for real.' : (gpsDenied ? 'Location is off, so this route starts from the middle of the map. Long-press the map to pick your start, or turn on location to navigate.' : 'Waiting for your location, so this route starts from the middle of the map.'), error: routeError, stops:supportsStops?plannedStops:null, addingStop, avoid:supportsAvoid?plannedAvoid:null, routeTemplate:activeRouteTemplate, planOptions:supportsPlans?{roundTrip:plannedRoundTrip,fixed:!!plannedOrigin,originName:(sp.name==='Your location'?'Selected starting point':sp.name)+' ('+sp.ll.map(v=>v.toFixed(5)).join(', ')+')',hasGps:!!freshMe()}:null, ...extra});
  if (route && !addingStop && !drive) {
    if (!planner || planner.route!==route) {
      resetPlanner();
      planner={route,category:'fuel',mode:'arrive_by',date:plannerUI.localInput(Date.now()+3600000),along:{},when:{}};
    }
    $('preview').insertAdjacentHTML('beforeend',plannerUI.plannerView(planner,search.CATEGORIES,plannedStops.length>=(plannedRoundTrip?7:8)));
  }
  placeFabs();
}
function resetPlanner() {
  planner?.along?.ctl?.abort(); planner?.when?.ctl?.abort(); planner=null;
}
const plannerParked=()=>!drive && !addingStop && sheetOpen==='preview' && !(freshMe()?.speed>=1);
const currentPlanner=(p,key,ctl)=>planner===p && p.route===route && !drive && !addingStop && sheetOpen==='preview' && p[key].ctl===ctl && !ctl.signal.aborted;
function plannerError(e) {
  return e.code==='plan_mismatch'?'Cannot verify stops or avoid choices for this estimate. Try again.':'Could not calculate an estimate. Try again.';
}
async function runPlanner(key) {
  const p=planner;
  if (!p || !plannerParked()) {toast('Use route planning while parked.');return;}
  if (p[key].loading) return;
  const plan=ui.previewPlan(routeOrigin,dest,plannedStops,plannedRoundTrip), avoid=plannedAvoid.slice(), now=Date.now();
  const ctl=new AbortController(), state=p[key]={ctl,loading:true};
  const checked=async opts=>plannerUI.checkedSet(opts,await provider.route(opts));
  renderPreview();
  try {
    if(key==='along') {
      if(plannedStops.length>=(plannedRoundTrip?7:8))throw new Error('full');
      const cat=search.CATEGORIES.find(c=>c.id===p.category);
      const raw=await search.searchCorridor(cat,corridor(route,0),ALONG.bufferM,ctl.signal);
      if(!currentPlanner(p,key,ctl))return;
      const candidates=placesAlong(p.route,raw,0).filter(r=>plannerUI.canInsert(p.route,r,plannedRoundTrip,plannedStops));
      let baselineProvider=null;
      const sets=new Map();
      const compare=async opts=>{
        const set=await checked(opts);
        if(baselineProvider===null)baselineProvider=set.provider;
        if(set.provider!==baselineProvider)throw Object.assign(new Error('Provider changed'),{code:'plan_mismatch'});
        sets.set(JSON.stringify(opts.stops),set);
        return set;
      };
      state.results=candidates.length?(await addedTimes({...plan,route:p.route,fromM:0,avoid,now,signal:ctl.signal},candidates,compare)).results:[];
      state.sets=sets; state.at=now;
    } else {
      const when=plannerUI.futureTime(p.date,now);
      if(when===null){state.error='Choose a valid date and time in the future.';return;}
      const history=!plannedRoundTrip&&!plan.stops.length?oneWayTrips('real'):[];
      const predict=(date,seconds)=>predictTrip(history,plan.destination[0],plan.destination[1],new Date(date),seconds);
      if(p.mode==='arrive_by') state.result=await leaveBy({...plan,arriveBy:when,avoid,now,signal:ctl.signal},checked,predict);
      else {
        const set=await checked({...plan,avoid,signal:ctl.signal,alternatives:false,...(when-now>=60000?{departAt:when}:{})});
        const routeS=set.routes[0].durationS;
        state.result=planArrive({departAt:when,routeS,forecast:set.departAt===when,personal:predict(when,routeS)});
      }
    }
  } catch(e) {state.error=plannerError(e);}
  finally {if(currentPlanner(p,key,ctl)){state.loading=false;renderPreview();}}
}
function addPlannerStop(index) {
  const p=planner, state=p?.along, r=state?.results?.[index];
  if(!plannerParked()){toast('Use route planning while parked.');return;}
  if(!r||r.error||!state.sets||Date.now()-state.at>120000||!plannerUI.canInsert(route,r,plannedRoundTrip,plannedStops)){toast('Search again for a fresh stop estimate.');return;}
  const set=state.sets.get(JSON.stringify(r.stops));
  try {
    plannerUI.checkedSet({...ui.previewPlan(routeOrigin,dest,plannedStops,plannedRoundTrip),stops:r.stops,avoid:plannedAvoid},set);
  } catch {toast('Route could not be verified. Search again.');return;}
  plannedStops=(plannedRoundTrip?r.stops.slice(0,-1):r.stops).map(p=>p.slice());
  activeRouteTemplate=null;
  mv.setStops(plannedStops);
  if(plannedRoundTrip)routing.markRoundTrip(set,dest.name);
  routeSet=routing.labelRoutes(set);selectRoute(0,true);
}
$('preview').addEventListener('input',e=>{
  if(!planner)return;
  const k=e.target.dataset.planner;
  if(!['category','mode','date'].includes(k))return;
  if(planner[k]===e.target.value)return;
  const key=k==='category'?'along':'when';
  planner[key].ctl?.abort();planner[key]={};planner[k]=e.target.value;
  const section=e.target.closest('.route-planner');
  section.querySelector('[role=status]').replaceChildren();
  const action=section.querySelector(k==='category'?'[data-act=planner-search]':'[data-act=planner-time]');
  action.disabled=k==='category'&&plannedStops.length>=(plannedRoundTrip?7:8);
});
function updatePreviewTraffic() {
  if(drive||sheetOpen!=='preview'||!route)return;
  const age=ui.trafficDataAge(route,null,routeSet?.requestedAt);
  const el=$('previewTraffic'), html=ui.trafficPreview(route,age);
  if(el&&el.innerHTML!==html)el.innerHTML=html;
  mv.setTrafficPresentation(route,ui.trafficFresh(age));
}
setInterval(updatePreviewTraffic,30000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')updatePreviewTraffic();});
async function chooseDest(d, keepStops=false) {
  if(drive)return;
  resetPlanner();
  cancelSearch(); addressReq?.abort();
  if(!keepStops){plannedRoundTrip=false;plannedOrigin=null;plannedStops=[];activeRouteTemplate=null;plannedAvoid=supportsAvoid?ui.readAvoid():[];} addingStop=false; mv.setStops(plannedStops);
  show('results',false); q.blur(); dest = d; routeError = null;
  if(!d.sub || d.hasStreet!==true) {
    const a=addressReq=new AbortController();
    search.reverse(d,a.signal,true).then(addr=>{
      if(dest!==d||a.signal.aborted||!addr)return;
      d.sub=addr; d.hasStreet=true; places.addRecent(d); places.updateSavedAddress(d,addr);
      if(!drive && sheetOpen==='preview' && !routeReq?.signal.aborted)renderPreview();
    }).catch(()=>{});
  }
   route = null; routeSet = null; routeSel = 0; routeOrigin = plannedOrigin ? {...plannedOrigin,real:ui.atPlannedStart(plannedOrigin,freshMe())} : startPoint();
  if(plannedRoundTrip&&!plannedOrigin)plannedOrigin={...routeOrigin,fixed:true};
  places.addRecent(d);
  mv.setDest(d); mv.drawRoute(null); mv.setRoadSigns([]); signsKey='';
  renderPreview(); sheet('preview');
  routeReq?.abort(); const ctl = routeReq = new AbortController();
  try {
    const plan=ui.previewPlan(routeOrigin,d,plannedStops,plannedRoundTrip), requestedStops=plan.stops, requestedAvoid=plannedAvoid.slice();
    const opts={alternatives:true,signal:ctl.signal,avoid:requestedAvoid};
    const set = supportsPlans ? await routing.planRoutes(plan,opts) : await routing.routes(plan.origin,plan.destination,{...opts,stops:requestedStops});
    if (set?.roundTrip && routing.markRoundTrip) routing.markRoundTrip(set, d.name); // turnaround is spoken by its place name
    if (dest !== d || ctl.signal.aborted || routeReq!==ctl) return;
    if (!ui.routePlanMatches(plan,set)) {routeError='Routing service did not preserve the planned endpoints and stops. Try again.';renderPreview();return;}
    if (!ui.sameAvoid(requestedAvoid,set.avoidRequested) || set.routes.some(r=>!ui.sameAvoid(requestedAvoid,r.avoidRequested))) {routeError='Routing service did not preserve your avoid choices. Try again.';renderPreview();return;}
    routeSet = routing.labelRoutes(set); selectRoute(0, true);
  } catch (e) {
    if (dest !== d || ctl.signal.aborted || routeReq!==ctl || e.code === 'aborted') return;
    routeError = e.code === 'too_many_stops' ? 'Remove a stop to plan a round trip (7 intermediate stops maximum).' : e.code === 'no_route' ? 'No driving route found to this place.' : e.code === 'bad_response' ? 'The route service sent an answer Roadlog couldn\'t read.' : 'The route service isn\'t reachable right now.'; renderPreview();
  }
}
function selectRoute(i, fit) {
  resetPlanner();
  routeError = null; routeSel = i; route = routeSet.routes[i];
  mv.drawRoutes(routeSet.routes, i, k => {if(!addingStop)selectRoute(k, false);});
  mv.setTrafficPresentation(route,ui.trafficFresh(ui.trafficDataAge(route,null,routeSet.requestedAt)));
  mv.setRoadSigns(route.routeSigns||[],route); signsKey=''; // lights and signs along the chosen route (Mapbox)
  renderPreview();
  if (fit) mv.fit($('preview').offsetHeight);
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&addingStop){addingStop=false;if(dest&&sheetOpen==='preview')renderPreview();}});
function clearRoute() { plannedOrigin=null;plannedRoundTrip=false;activeRouteTemplate=null;plannedStops=[];addingStop=false;mv.setStops([]); routeError = null; addressReq?.abort(); routeReq?.abort(); route = null; routeSet = null; dest = null; routeOrigin = null; mv.drawRoute(null); mv.setRoadSigns([]); signsKey=''; mv.setDest(null); sheet(null); }
$('preview').addEventListener('click', e => {
  const button=e.target.closest('[data-act]');
  const a = button?.dataset.act;
  if(a==='planner-search'){runPlanner('along');return;}
  if(a==='planner-time'){runPlanner('when');return;}
  if(a==='planner-add'){addPlannerStop(Number(button.dataset.index));return;}
  if(a==='round-trip'&&supportsPlans&&dest&&!addingStop){
    if(!plannedRoundTrip&&plannedStops.length>=8)return;
    plannedRoundTrip=!plannedRoundTrip;
    if(plannedRoundTrip&&!plannedOrigin)plannedOrigin={...(routeOrigin??startPoint()),fixed:true};
    chooseDest(dest,true);return;
  }
  if(a==='reverse-route'&&supportsPlans&&dest&&routeOrigin&&!plannedRoundTrip&&!addingStop){
    const reverse=ui.reversedPreview(routeOrigin,dest,plannedStops);
    plannedOrigin=reverse.origin;plannedStops=reverse.stops;activeRouteTemplate=null;
    q.value=reverse.dest.name;chooseDest(reverse.dest,true);return;
  }
  if(a==='use-current-start'&&supportsPlans&&dest&&!addingStop&&freshMe()){
    plannedOrigin=null;chooseDest(dest,true);return;
  }
  if(a==='avoid-toggle'&&supportsAvoid&&dest){plannedAvoid=ui.toggleAvoid(plannedAvoid,button.dataset.avoid,!activeRouteTemplate);chooseDest(dest,true);return;}
  if(a==='stop-add'&&supportsStops&&plannedStops.length<(plannedRoundTrip?7:8)){resetPlanner();addingStop=true;dismissSearch();renderPreview();$('preview').classList.remove('expanded');toast('Tap the map to add a stop');return;}
  if(a==='stop-cancel'){addingStop=false;renderPreview();return;}
  if(a?.startsWith('stop-')&&supportsStops&&dest){plannedStops=ui.editStops(plannedStops,a.slice(5),Number(button.dataset.index));chooseDest(dest,true);return;}
  if (a === 'close') { clearRoute(); mv.clearResults(); q.value = ''; show('clear', false); }
  if (a === 'back') { const keep = S; clearRoute(); S = keep; listRender(); showMarkers(false); mv.highlight(S.sel); }
  if (a === 'save') openSave(dest);
  if (a === 'save-route') openRouteSave();
  if (a === 'retry' && dest) chooseDest(dest,true);
  const alt = e.target.closest('[data-route]'); if (alt && routeSet && !addingStop) selectRoute(+alt.dataset.route, false);
  if (a === 'start') { mv.clearResults(); startDrive(false); }
  if (a === 'demo') { mv.clearResults(); startDrive(true); }
});

/* ---------- driving ---------- */
const ARRIVE_CONFIRM_M = 75; // raw fix within this of the route end (GPS error + entrance roads)
// Navigator: js/nav/progress.js (ChatGPT) turns each fix into the NavState in docs/NAV-CONTRACT.md.
async function startDrive(demo) {
  if (drive || !route || !dest || addingStop) return;
  const current=freshMe();
  // No fix yet is fine: the drive starts and waits for GPS (Phase 1 behaviour, browser check s6).
  if(!demo && plannedOrigin && current && !ui.atPlannedStart(plannedOrigin,current)){toast('Move near the planned start or use your current location as start.');return;}
  if(!demo && !plannedOrigin && current && (!routeOrigin.real || hav(routeOrigin.ll,[current.lat,current.lon])>60)) {
    toast('Refreshing route from your current location. Tap Start when ready.');
    chooseDest(dest,true);return;
  } // guard: a second tap must not start a second trip
  const kind = demo ? 'demo' : 'real';
  const destination=ui.routeEnd(routeOrigin,dest,plannedRoundTrip);
  const hist = plannedRoundTrip?null:destinationStats(oneWayTrips(kind), destination.lat, destination.lon);
  let sim = null;
  if (demo) sim = createSim(route, fix => onDriveFix(fix), 4);
  const clock = demo ? () => sim.t : () => Date.now();
  const origin = {lat: +routeOrigin.ll[0].toFixed(5), lon: +routeOrigin.ll[1].toFixed(5), label: demo ? 'Demo start' : 'Your location'};
  drive = {demo, sim, hist, destination, roundTrip:plannedRoundTrip, session: createSession({kind, route, dest:destination, origin, clock}), route, gate: createRerouteGate({demo}),
    camera: createDriveCamera(), nav: createNavigator(route, NAV), guide: createSpokenGuidance({voice}), gps: null, gotFix: false, arriveHits: 0, watch: null};
  // Close and cancel the planner before touching the map. The first fix/watchdog
  // lays out the finished driving HUD; avoid measuring the old preview in between.
  sheet(null,{layout:false}); dismissSearch();
  syncReportSafety();
  const owner=drive;
  drive.glide=createDriveGlide({draw:point=>{mv.moveMe(point);if(owner.view3d)d3.moveMe(point);},active:()=>drive===owner&&document.visibilityState!=='hidden'});
  drive.glide.setRoute(drive.nav.route);
  drive.road=roadInfo.createRoadInfo({onUpdate:()=>{if(drive===owner)updateRoad();}});
  drive.latestFix=null; drive.latestState=null; drive.trafficAt=routeSet?.requestedAt??null;
  // Traffic is optional; initialize again if a later reroute recovers from OSRM.
  ui.ensureTrafficMonitor(drive, () => drive===owner);
  mv.setDest(destination); mv.setStops([]);
  mv.beginDrive(route,!demo&&ui.trafficFresh(ui.trafficDataAge(route,null,drive.trafficAt)));
  document.body.classList.add('driving');
  show('top', false); show('fabs', false); show('banner', true); show('navbar', true); showRouteInfo('', route); show('mute', true); renderMute();
  follow = true; show('recenter', false);
  mv.setNavMode(true);
  // Start from the route overview and fly in close on the car (2D or 3D).
  const startPoint = !demo && current ? [current.lat, current.lon] : route.geometry[0];
  drive.cameraPoint = startPoint;
  drive.introUntil = performance.now() + 1900;
  drive.view3d = viewMode==='3d' && canUse3D();
  if (drive.view3d) {
    document.body.classList.add('view3d');
    mv.map.setView(startPoint, drive.camera.zoom);
    d3.show(route, destination).then(ok => { if (!ok || drive!==owner) return; d3.overview(route); d3.moveMe(startPoint, drive.lastHeading); d3.follow(startPoint, drive.camera.view, {intro:true}); });
  } else {
    mv.map.flyTo(startPoint, drive.camera.zoom, {duration:1.6});
  }
  if(demo || current) voice.say(routing.stepText(route.steps[0], destination.name), {protect: true});   // the first turn cue waits for it to finish
  if (demo) { show('simbar', true); setSimButtons(4); sim.start(); }
  else {
    // use the last real position only if it is recent; never invent one
    if (current) onDriveFix(current); else watchTick(drive);
    // GPS watchdog: notices when fixes stop arriving (tunnels, garages)
    const d = drive;
    if(!d)return;
    d.watch = setInterval(() => { if (drive === d) watchTick(d); }, 1000);
  }
  const started=drive;
  try { if (navigator.wakeLock) {const lock=await navigator.wakeLock.request('screen'); if(drive===started)wakeLock=lock;else lock.release();} } catch (e) {}
}
document.addEventListener('visibilitychange', async () => { const d=drive; if(d && document.visibilityState==='hidden')d.glide.stop(); if (d && document.visibilityState === 'visible' && navigator.wakeLock) try { const lock=await navigator.wakeLock.request('screen'); if(drive===d)wakeLock=lock;else lock.release(); } catch {} });

// no new fix this second: let the navigator age the GPS state, and keep the banner honest
function watchTick(d) {
  const st = d.nav.update(null, Date.now()), live = d.session.live();
  const {model} = d.guide.update(st, {destName: d.destination.name, fresh: false});     // stops any cue first if guidance went unreliable
  d.model = model;
  ui.hud(hudEl, {model, live, demo: d.demo, simX: d.sim?.x || 1, hist: d.hist, destName: d.destination.name});
  refreshTurns(d,st,model);
  // GPS gap: keep the countdown and car moving along the route at the last speed, marked approximate (js/nav/gap.js)
  const gap = (st.gps!=='ok' || Date.now()-(d.latestFix?.t??Date.now())>2500) && d.latestStateRoute===d.route ? d.gapEst?.estimate(Date.now()) : null;
  if (gap || st.gps!=='ok') d.glide.stop();
  if (gap) { if (Number.isFinite(gap.toManeuverM)) hudEl.bdist.textContent = '≈ ' + f.dist(gap.toManeuverM, true); mv.setMe(pointAt(d.route, gap.alongM), null, live.heading); }
  if(st.gps!=='ok'){d.arriveHits=0;updateCompass(null);}
  d.latestState=st;d.latestStateRoute=d.route;updateRoad();updateTraffic(d);
  placeFabs();
  setGps(st.gps);                                                  // then "GPS signal lost" can be heard
}
function setGps(state) {
  if (!drive || drive.gps === state) return;
  const was = drive.gps; drive.gps = state;
  $('gpsnote').textContent = !drive.gotFix && state !== 'ok' ? 'Waiting for GPS signal…' : state === 'lost' ? 'GPS signal lost. Keep following the road; directions resume when it returns.' : state === 'weak' ? 'Weak GPS signal. Directions may lag.' : '';
  show('gpsnote', state !== 'ok');
  if (state !== 'ok' || !drive.gotFix) $('spd').textContent = '–';
  if (state === 'lost' && drive.gotFix) { if (!drive.lostSaid) voice.say('GPS signal lost'); drive.lostSaid = true; }
  if (state === 'ok') drive.lostSaid = false;   // say it once per outage, even if the state flickers weak/lost
  if (state === 'ok' && was === 'lost') toast('GPS signal is back', 2000);
}

function onDriveFix(fix) {
  if (!drive) return;
  const r = drive.route;
  const now = drive.demo ? fix.t : Date.now();
  const st = drive.nav.update(fix, now);
  if(st.fixAccepted)drive.session.push(fix);
  const live = drive.session.live();
  if (st.gps === 'ok') drive.gotFix = true;
  setGps(st.gps);
  drive.latestFix=fix; drive.latestState=st; drive.latestStateRoute=drive.route;
  drive.stopFixAccepted=st.fixAccepted;
  const reliable=st.fixAccepted && st.gps==='ok';
  if(reliable && Number.isFinite(fix.lat)&&Number.isFinite(fix.lon)) {
    updateCompass(fix,live.heading);
    if(!drive.demo){const a=st.alongM||0;drive.road.refresh(fix,{points:[600,1400].map(m=>pointAt(r,Math.min(a+m,r.cum[r.cum.length-1])))});}   // fetch road data ahead along the route
  } else updateCompass(null);
  updateRoad();
  const p = [fix.lat, fix.lon];
  if(!reliable)drive.glide.stop();
  if(reliable) {
  // Only marker and camera use the display point; p remains raw for arrival and rerouting.
  const fallback = driveMarkerPoint(st, fix, drive.road, markerSelector, drive.demo) ?? p;
  const drawSpeed = Number.isFinite(fix.speed)&&fix.speed>=0&&fix.speed<=67 ? fix.speed : live.currentMs;
  const displayPoint = drive.glide.update(st, fix, drawSpeed, fallback, drive.demo ? drive.sim.x : 1);
  mv.setMe(displayPoint, null, live.heading);
  if (drive.view3d) { if (Number.isFinite(live.heading)) drive.lastHeading = live.heading; d3.moveMe(displayPoint, live.heading); }
  if(st.routeState==='on_route') {
    let lo=0,hi=r.cum.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(r.cum[mid]<=st.alongM)lo=mid;else hi=mid;}
    if(st.alongM>0 || drive.progressDrawn) {
      mv.setProgress(r,lo,pointAt(r,st.alongM),st.alongM);
      if (drive.view3d) { const p = pointAt(r,st.alongM); d3.setProgress([p].concat(r.coords.slice(lo+1)), r.coords.slice(0,lo+1).concat([p])); }
      drive.progressDrawn=true;
    }
  }
  const zoom = drive.camera.update(st, fix, live, r, performance.now());
  drive.cameraPoint = displayPoint;
  if (follow && !(performance.now() < drive.introUntil)) {
    if (drive.view3d) d3.follow(displayPoint, drive.camera.view, {animate: !drive.demo || drive.sim.x < 12});
    else followDriveCamera(mv.map, displayPoint, zoom, !drive.demo || drive.sim.x < 12);
  }
  }
  // Arrival: the navigator's route-progress check, confirmed by the raw position being near the
  // route end or the destination pin on two fixes in a row (one GPS jump can't end the trip).
  const nearEnd = reliable && (hav(p, r.geometry[r.geometry.length - 1]) <= ARRIVE_CONFIRM_M || hav(p, [drive.destination.lat, drive.destination.lon]) <= NAV.arriveRadiusM);
  drive.arriveHits = st.arrived && nearEnd ? drive.arriveHits + 1 : 0;
  if (drive.arriveHits >= 2) return arrive();
  if (st.reroute) maybeReroute(p, Number.isFinite(fix.heading) ? fix.heading : live.heading);
  updateTraffic(drive);
  if(reliable)checkTraffic(drive,p,Number.isFinite(fix.heading)?fix.heading:live.heading);
  // Turn-by-turn: the guidance engine schedules cues; speech.js speaks them now or drops them.
  // adaptive cue distances: the fix's own speed (no smoothing lag), else the trip's filtered speed
  const speedMps = st.gps !== 'ok' ? undefined : Number.isFinite(fix.speed) && fix.speed >= 0 && fix.speed<=67 ? fix.speed : Number.isFinite(live.currentMs) ? live.currentMs : undefined;
  const {model} = drive.guide.update(st, {speedMps, destName: drive.destination.name});
  checkReportsAhead(drive, st);
  drive.model = model;
  if (!drive.demo) { drive.gapEst ??= createGapEstimator(); if (reliable) drive.gapEst.note(st, speedMps, now); }
  ui.hud(hudEl, {model, live, demo: drive.demo, simX: drive.sim?.x || 1, hist: drive.hist, destName: drive.destination.name});
  refreshTurns(drive,st,model);
  placeFabs();
}
// Parked-only stop insertion. Keep the original trip active until a validated
// route is explicitly accepted; abort on movement, GPS loss, route change or close.
const remainingDriveStops=d=>rerouteEngine.remainingStops(d.route,d.latestState);
function stopAvailable(d) {
  if(!plannerUI.driveStopReady(d,Date.now())||document.hidden)return false;
  const stops=remainingDriveStops(d);
  return stops.length<8 && (!d.roundTrip||stops.length>0);
}
function closeDriveStop() {
  driveStop?.ctl?.abort();driveStop=null;
  if($('driveStopDialog').open)$('driveStopDialog').close();
}
function stopContextValid(p) {
  const d=p?.d;
  return !!p && driveStop===p && drive===d && d.route===p.original && stopAvailable(d) &&
    $('driveStopDialog').open && $('driveStopAck').checked &&
    (!p.from || (Date.now()-p.at>=0 && Date.now()-p.at<=120000 &&
      hav(p.from,[d.latestFix.lat,d.latestFix.lon])<=30 &&
      Math.abs(d.latestState.alongM-p.fromM)<=30 &&
      ui.sameStops(p.remaining,remainingDriveStops(d))));
}
function syncDriveStop() {
  show('driveStopButton',!!drive&&!drive.demo);
  $('driveStopButton').disabled=!stopAvailable(drive);
  if(driveStop && (!stopAvailable(drive)||drive!==driveStop.d||drive.route!==driveStop.original ||
      (driveStop.from&&!stopContextValid(driveStop))))closeDriveStop();
}
$('driveStopButton').addEventListener('click',()=>{
  if(!stopAvailable(drive)||driveStop)return;
  clearTrafficOffer(drive,true);
  driveStop={d:drive,original:drive.route};
  $('driveStopAck').checked=false;$('driveStopSearch').disabled=true;
  $('driveStopCategory').innerHTML=search.CATEGORIES.map(c=>'<option value="'+f.esc(c.id)+'">'+f.esc(c.label)+'</option>').join('');
  $('driveStopResults').replaceChildren();$('driveStopDialog').showModal();
});
$('driveStopDialog').addEventListener('close',()=>{if(!$('driveStopDialog').open)closeDriveStop();});
$('driveStopClose').addEventListener('click',closeDriveStop);
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeDriveStop();});
function resetDriveStopSearch() {
  if(!driveStop)return;
  const {d,original}=driveStop;driveStop.ctl?.abort();driveStop={d,original};
  $('driveStopResults').replaceChildren();$('driveStopSearch').disabled=!$('driveStopAck').checked;
}
$('driveStopAck').addEventListener('change',resetDriveStopSearch);
$('driveStopCategory').addEventListener('change',resetDriveStopSearch);
$('driveStopSearch').addEventListener('click',async()=>{
  const p=driveStop;
  if(!stopContextValid(p)||p.loading)return;
  const d=p.d, fix=d.latestFix;
  p.ctl?.abort();const ctl=p.ctl=new AbortController();
  Object.assign(p,{from:[fix.lat,fix.lon],fromM:d.latestState.alongM,remaining:remainingDriveStops(d),at:Date.now(),loading:true,results:[],sets:new Map()});
  const avoid=ui.normalizeAvoid(d.route.avoidRequested), destination=[d.destination.lat,d.destination.lon];
  const valid=()=>stopContextValid(p)&&p.ctl===ctl&&!ctl.signal.aborted;
  $('driveStopSearch').disabled=true;$('driveStopResults').textContent='Finding places and calculating detours…';
  try {
    const cat=search.CATEGORIES.find(c=>c.id===$('driveStopCategory').value);
    const raw=await search.searchCorridor(cat,corridor(p.original,p.fromM),ALONG.bufferM,ctl.signal);
    if(!valid())return;
    const candidates=placesAlong(p.original,raw,p.fromM).filter(r=>plannerUI.driveStopPlan(p.original,p.fromM,r,p.remaining,d.roundTrip));
    let baselineProvider=null;
    const compare=async opts=>{
      if(!valid())throw Object.assign(new Error('Stale stop search'),{code:'aborted'});
      const set=plannerUI.checkedSet(opts,await provider.route(opts));
      if(!valid())throw Object.assign(new Error('Stale stop search'),{code:'aborted'});
      if(baselineProvider===null)baselineProvider=set.provider;
      if(set.provider!==baselineProvider)throw Object.assign(new Error('Provider changed'),{code:'plan_mismatch'});
      p.sets.set(JSON.stringify(opts.stops),set);return set;
    };
    p.results=candidates.length?(await addedTimes({route:p.original,fromM:p.fromM,origin:p.from,destination,heading:fix.heading,avoid,now:p.at,signal:ctl.signal},candidates,compare)).results:[];
    if(valid())$('driveStopResults').innerHTML=plannerUI.driveStopResults(p.results);
  }catch(e){if(valid())$('driveStopResults').textContent=plannerError(e);}
  finally{if(valid()){p.loading=false;$('driveStopSearch').disabled=false;}}
});
$('driveStopResults').addEventListener('click',e=>{
  const button=e.target.closest('[data-drive-stop-add]');if(!button)return;
  const p=driveStop,r=p?.results?.[Number(button.dataset.driveStopAdd)];
  if(!stopContextValid(p)||!r||r.error){closeDriveStop();return;}
  const d=p.d, plan=plannerUI.driveStopPlan(d.route,d.latestState.alongM,r,remainingDriveStops(d),d.roundTrip);
  const set=p.sets.get(JSON.stringify(r.stops));
  if(!plan||!ui.sameStops(plan.stops,r.stops)){toast('Search again for a fresh stop estimate.');closeDriveStop();return;}
  try{
    plannerUI.checkedSet({origin:p.from,destination:[d.destination.lat,d.destination.lon],stops:r.stops,avoid:ui.normalizeAvoid(d.route.avoidRequested)},set);
  }catch{toast('Route could not be verified. Keeping the current route.');closeDriveStop();return;}
  if(d.roundTrip)routing.markRoundTrip(set,dest?.name);
  closeDriveStop();clearTrafficOffer(d,true);
  replaceDriveRoute(d,set.routes[0],set,p.from);
  showRouteInfo('Stop added · route updated',d.route);voice.say('Route updated');placeFabs();
});

// one reroute at a time, never during the cooldown, never on demo drives (rules in reroute.js)
function maybeReroute(p, heading) {
  if (drive.gate.allow(Date.now(), drive.gps)) reroute(p, heading);
}
async function reroute(p, heading) {
  const d = drive, ctl = d.gate.begin(Date.now()); let ok = false;
  closeDriveStop();
  clearTrafficOffer(d,true);
  toast('Finding a new route…', 2000);
  try {
    const stops = rerouteEngine.remainingStops?.(d.route, d.latestState) ?? [], avoid=ui.normalizeAvoid(d.route.avoidRequested);
    const set = await routing.rerouteRoutes(p, [d.destination.lat, d.destination.lon], {signal:ctl.signal, heading, stops, avoid});
    if (d.roundTrip && stops.length && routing.markRoundTrip) routing.markRoundTrip(set, dest?.name);
    if (drive !== d || ctl.signal.aborted) return;
    const decision = rerouteDecision(d.latestState, {from: p, fix: d.latestFix, nowMs: Date.now()});
    if (decision === 'on_route') { ok = true; return; }   // back on the route meanwhile: keep it
    if (decision !== 'apply') { ok = undefined; return; } // weak GPS or moved on: keep the old route, ask again later
    if(!ui.routePlanMatches({origin:p,destination:[d.destination.lat,d.destination.lon],stops},set)){toast('Updated route did not preserve the plan. Keeping the current route.');return;}
    const r = set.routes[0];
    if (!ui.sameStops(stops, rerouteEngine.remainingStops?.(d.route, d.latestState) ?? [])) { ok = undefined; return; }
    if (!ui.sameStops(stops, r.stops ?? [])) {toast('Updated route did not preserve stops. Keeping the current route.');return;}
    if(!ui.sameAvoid(avoid,r.avoidRequested)){toast('Updated route did not preserve avoid choices. Keeping the current route.');return;}
    replaceDriveRoute(d,r,set,p);
    showRouteInfo(set.routes.length===1?'Route updated · 1 route available':`Fastest estimate selected · ${set.routes.length} routes compared`,r);
    voice.say('Route updated'); ok = true;
  } catch (e) {
    if (e.code !== 'aborted' && drive === d) toast('Could not update the route. It will try again.');
  } finally { d.gate.end(ctl, ok); }   // failures make the next try wait longer
}
// Shared active-route replacement path: the trip session stays intact.
function replaceDriveRoute(d,r,set,p) {
  d.route=r; route=r; routeSet=set; routeSel=set.routes.indexOf(r); routeOrigin={ll:p,real:true};
  d.arriveHits=0;d.stopFixAccepted=false;d.nav.setRoute(r);d.glide.setRoute(d.nav.route);d.guide.reset();d.gapEst?.reset();mv.drawRoute(r);if(d.view3d)d3.show(r,d.destination);
  d.trafficAt=set.requestedAt??null;ui.ensureTrafficMonitor(d, () => drive===d);updateTraffic(d);
  updateRoad(); // clear old-route signs until a state for the replacement route arrives
}
function showRouteInfo(message, current) {
  const notice=ui.avoidNotice(current);
  $('routeinfo').textContent=[message,notice].filter(Boolean).join(' · ');
  show('routeinfo',!!(message||notice));
}
// Traffic offers never take over automatically. Bind a response to the request's
// drive, route, fresh GPS and exact remaining stops; discard stale answers.
function trafficReady(d) {
  return d && drive===d && !driveStop && !d.demo && d.route.trafficAware && d.latestStateRoute===d.route &&
    d.latestState?.gps==='ok' && d.latestState?.routeState==='on_route' && !d.latestState.arrived &&
    d.latestFix && Number.isFinite(d.latestFix.t) && Math.abs(Date.now()-d.latestFix.t)<=3000 && !d.gate.busy;
}
function clearTrafficOffer(d,abort=false) {
  if(d){if(abort)d.trafficCtl?.abort();d.trafficOffer=null;}
  show('trafficOffer',false);
}
function validOffer(d, offer) {
  return !!offer && trafficReady(d) && d.route===offer.original && Date.now()-offer.at>=0 && Date.now()-offer.at<=30000 &&
    hav(offer.from,[d.latestFix.lat,d.latestFix.lon])<=75 &&
    ui.sameStops(offer.stops,rerouteEngine.remainingStops?.(d.route,d.latestState)??[]);
}
function updateTraffic(d) {
  const ready=trafficReady(d);
  const data=ready&&d.trafficApi?d.trafficApi.trafficAhead(d.route,d.latestState):null;
  const along=d?.latestStateRoute===d?.route?d?.latestState?.alongM:null;
  const age=ui.trafficDataAge(d?.route,along,d?.trafficAt);
  const {label,legend,colors}=ui.drivingTrafficView({route:d?.route,state:d?.latestState,data,demo:d?.demo,ageMs:age,ready});
  if($('trafficDelay').textContent!==label)$('trafficDelay').textContent=label;show('trafficDelay',!!label);
  if($('trafficLegend').innerHTML!==legend)$('trafficLegend').innerHTML=legend;show('trafficLegend',!!legend);
  if(d?.route)mv.setTrafficPresentation(d.route,colors,along);
  if(d?.trafficOffer&&!validOffer(d,d.trafficOffer)){d.monitor?.decline(Date.now());clearTrafficOffer(d);}
  if(!ready&&d?.trafficCtl)d.trafficCtl.abort();
}
async function checkTraffic(d,p,heading) {
  if(!trafficReady(d)||!d.monitor||d.trafficCtl||d.trafficOffer||!d.monitor.due(Date.now(),d.latestState,d.route))return;
  const started=Date.now(), ctl=d.trafficCtl=new AbortController(), original=d.route, stops=rerouteEngine.remainingStops?.(original,d.latestState)??[], avoid=ui.normalizeAvoid(original.avoidRequested);
  d.monitor.checked(Date.now());
  try{
    const set=await routing.routes(p,[d.destination.lat,d.destination.lon],{alternatives:true,heading,stops,avoid,signal:ctl.signal,tries:1});
    if (d.roundTrip && stops.length && routing.markRoundTrip) routing.markRoundTrip(set, dest?.name);
    const context={original,from:p,stops,at:started};
    if(ctl.signal.aborted||!validOffer(d,context)||!ui.sameAvoid(avoid,set.avoidRequested)||!ui.routePlanMatches({origin:p,destination:[d.destination.lat,d.destination.lon],stops},set)||!ui.trafficResponseMatches(set,p,[d.destination.lat,d.destination.lon],stops)||!ui.trafficFresh(ui.trafficDataAge(null,null,set.requestedAt)))return;
    // Refresh the current route only after the same stale-response guards as offers.
    // Older engine snapshots have no refresh capability; preserve their behavior.
    const matching={...set,routes:set.routes.filter(r=>ui.sameAvoid(r.avoidRequested,avoid)&&ui.sameAvoid(r.avoid,original.avoid))};
    if(ui.refreshCheckedTraffic(d.trafficApi,original,d.latestState,matching,stops)){
      mv.refreshTraffic(original,d.latestState.alongM);
      updateTraffic(d);
    }
    const eligible={...set,routes:set.routes.filter(r=>ui.respectsAvoid(r,avoid))};
    if(!eligible.routes.length)return;
    const offer=d.monitor.evaluate(original,d.latestState,eligible);
    if(!offer?.route?.trafficAware||!ui.sameStops(stops,offer.route.stops??[]))return;
    const message=ui.trafficOfferText(offer,ui.trafficDataAge(original,d.latestState.alongM,d.trafficAt));if(!message)return;
    d.trafficOffer={...context,offer,set};
    $('trafficOfferText').textContent=message;
    show('trafficOffer',true);placeFabs();
  }catch{}finally{if(d.trafficCtl===ctl)d.trafficCtl=null;}
}
$('trafficKeep').addEventListener('click',()=>{if(drive){drive.monitor?.decline(Date.now());clearTrafficOffer(drive);placeFabs();}});
$('trafficSwitch').addEventListener('click',()=>{
  const d=drive, choice=d?.trafficOffer;
  if(!validOffer(d,choice)){clearTrafficOffer(d);placeFabs();return;}
  const r=choice.offer.route;
  d.monitor.decline(Date.now());clearTrafficOffer(d,true);
  replaceDriveRoute(d,r,choice.set,choice.from);
  showRouteInfo('Faster route selected',r);voice.say('Route updated');placeFabs();
});
function endUi() {
  closeDriveStop();
  clearTrafficOffer(drive,true); show('trafficDelay',false);show('trafficLegend',false);
  setTurnsOpen(false);
  drive?.glide?.stop();
  if (drive?.sim) drive.sim.stop();
  if (drive?.watch) clearInterval(drive.watch);
  drive?.gate?.cancel();
  drive?.guide?.reset();
  drive?.road?.reset(); signsKey=''; signPanelHtml=''; $('roadSignPanel').innerHTML=''; mv.setRoadSigns([]); show('road-sign-legend',false); show('routeinfo',false); ui.renderSpeedLimit({sign:$('limit'),value:$('limitval'),warning:$('limitover')});                           // silence and forget any pending cue
  show('gpsnote', false);
  try { wakeLock?.release(); } catch (e) {} wakeLock = null;
  for (const id of ['banner', 'navbar', 'mute', 'recenter', 'simbar']) show(id, false);
  document.body.classList.remove('driving','view3d');
  d3.hide();
  show('top', true); show('fabs', true);
  mv.setNavMode(false);
  if (drive?.demo) { mv.clearMe(); if (me) mv.setMe([me.lat, me.lon], me.acc); }
}
function arrive() {
  const d = drive;
  const trip = d.session.finish();
  if(d.roundTrip)trip.roundTrip=true;
  const before = d.roundTrip?null:destinationStats(oneWayTrips(trip.kind), d.destination.lat, d.destination.lon); // history before this trip
  if (!store.add(trip)) toast('Could not save on this phone (storage is off).');
  endUi(); drive = null; placeFabs(); updateCompass(null);
  voice.say('You have arrived');
  mv.drawRoute(null);
  openReport(trip, before, false);
}
function openReport(trip, before, fromHistory) {
  if (mini) { mini.remove(); mini = null; }
  $('report').innerHTML = ui.report(trip, {before, fromHistory});
  if (trip.kind === 'demo') {
    const feedback = document.createElement('button');
    feedback.type = 'button'; feedback.textContent = 'Leave demo feedback';
    feedback.addEventListener('click', () => openFeedback('demo'));
    $('report').append(feedback);
  }
  $('report').dataset.trip = trip.id;
  sheet('report');
  mini = miniMap($('minimap'), trip.path, null);
  placeFabs();
}
$('report').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.act === 'done') { if (mini) { mini.remove(); mini = null; } clearRoute(); q.value = ''; show('clear', false); if (me) mv.map.setView([me.lat, me.lon], 15); }
  if (b.dataset.act === 'trips') { clearRoute(); openTrips(store.get($('report').dataset.trip)?.kind || 'real'); }
  if (b.dataset.act === 'close') openTrips(histKind);
  if (b.dataset.del) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; }
    store.remove(b.dataset.del); openTrips(histKind);
  }
});
$('endbtn').addEventListener('click', () => {
  if (!drive) return;
  endUi(); drive = null; placeFabs(); updateCompass(null); voice.stop();
  toast('Trip ended early, so it wasn\'t saved. Trips save when you arrive.', 4000);
  if (route && dest) { chooseDest(dest,true); }
});
mv.map.on('dragstart', () => { if (drive) { follow = false; show('recenter', true); } });
$('recenter').addEventListener('click', () => { follow = true; show('recenter', false); if (!drive?.cameraPoint) return; if (drive.view3d) d3.follow(drive.cameraPoint, drive.camera.view); else followDriveCamera(mv.map, drive.cameraPoint, drive.camera.zoom); });
$('locbtn').addEventListener('click', () => {
  if (freshMe()) mv.map.setView([me.lat, me.lon], 16);
  else toast(gpsDenied ? 'Location is off. Turn it on in your browser settings for this site.' : 'Looking for your location…', 5000);
});
function updateCompass(fix, fallback) {
  const h=fix&&fix.speed>=2&&fix.speed<=67 ? (Number.isFinite(fix.heading)?fix.heading:fallback) : null;
  $('headinglabel').textContent=Number.isFinite(h)?compass(h).replace('north','N').replace('south','S').replace('east','E').replace('west','W'):'N';
  $('compass').setAttribute('aria-label',Number.isFinite(h)?'North-up map; traveling '+compass(h):'North-up map; heading unavailable');
}
let signsKey='',signPanelHtml='';
function updateRoad() {
  if(!drive?.road)return;
  // Lazily replace the tracker on route identity change, without touching the engine's reroute wiring.
  if(drive.signTrackerRoute!==drive.route){
    drive.signTrackerRoute=drive.route;
    drive.signTracker=roadInfo.createSignTracker?.(drive.route) ?? null;
  }
  const info=roadSignView({road:drive.road,tracker:drive.signTracker,fix:drive.latestFix,state:drive.latestState,
    demo:drive.demo,routeMatches:drive.latestStateRoute===drive.route,route:drive.route});
  // red limit sign when clearly over a known limit for a few seconds (js/nav/speeding.js)
  drive.speedWatch??=createSpeedWatch();
  const sw=drive.speedWatch.update({speedMs:drive.latestFix?.speed,limitMph:info.limit,gpsOk:drive.latestState?.gps==='ok',t:drive.latestFix?.t??Date.now()});
  ui.renderSpeedLimit({sign:$('limit'),value:$('limitval'),warning:$('limitover')},info.limit,sw.over);
  const key=info.mapSigns.map(s=>[s.type,s.id,s.lat,s.lon,s.gates,s.source,s.atM].join(':')).sort().join(',');
  if(key!==signsKey){mv.setRoadSigns(info.mapSigns,drive.route);signsKey=key;}
  show('road-sign-legend',info.mapSigns.length>0);
  const html=roadSignPanel(info);
  if(html!==signPanelHtml){$('roadSignPanel').innerHTML=html;signPanelHtml=html;placeFabs();}
}
let saving=null, saveCtl=null, savingRoute=null;
function saveDialogMode(isRoute) {
  $('saveHeading').textContent=isRoute?'Save custom route':'Save a place';
  $('saveLabel').textContent=isRoute?'Route name':'Location name';
  $('saveSubmit').textContent=isRoute?'Save route':'Save location';
  $('saveRemove').textContent=isRoute?'Remove saved route':'Remove saved place';
  $('saveName').placeholder=isRoute?'Weekend drive, Errands…':'Home, Work, Favorite spot…';
}
function openRouteSave() {
  if(!supportsStops||drive||!dest||addingStop||sheetOpen!=='preview')return;
  closeSave();saveDialogMode(true);
  savingRoute={id:activeRouteTemplate?.id??null,dest:{...dest},stops:plannedStops.map(p=>p.slice()),roundTrip:plannedRoundTrip,...(supportsAvoid?{avoid:plannedAvoid.slice()}: {})};
  $('saveName').value=activeRouteTemplate?.name??'';
  $('saveAddress').textContent=(plannedRoundTrip?'Round trip · ':'')+plannedStops.length+' stop'+(plannedStops.length===1?'':'s')+' · '+dest.name+' · saved on this device. Recalculates from your location or chosen start when reopened.';
  show('saveRemove',!!savingRoute.id);show('saveDialog',true);$('saveName').focus();
}
function openSave(p) {
  if(!p||drive)return; closeSave();saveDialogMode(false);
  const old=places.findSaved(p);
  saving=places.withSavedAddress(p,old);
  $('saveName').value=old?.name || (p.name==='Dropped pin'||p.name==='Current location'?'':p.name);
  $('saveAddress').textContent=ui.placeAddress(saving);
  show('saveRemove',!!old); show('saveDialog',true); $('saveName').focus();
  if(saving.hasStreet!==true){
    const c=saveCtl=new AbortController();
    search.reverse(p,c.signal,true).then(addr=>{if(saveCtl===c&&!c.signal.aborted&&saving&&addr){saving.sub=addr;saving.hasStreet=true;$('saveAddress').textContent=addr;}}).catch(()=>{});
  }
}
function closeSave(){saveCtl?.abort();saveCtl=null;saving=null;savingRoute=null;show('saveDialog',false);}
function openSaveHere(){
  const fix=freshMe();const center=mv.map.getCenter();
  openSave({name:fix?'Current location':manual?'Dropped pin':'Map center',lat:fix?.lat??manual?.lat??center.lat,lon:fix?.lon??manual?.lon??center.lng,sub:'',hasStreet:false});
}
$('savedbtn').addEventListener('click',()=>{q.value='';show('clear',false);cancelSearch();home();});
$('saveCancel').addEventListener('click',closeSave);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('saveDialog').classList.contains('hide')){e.preventDefault();closeSave();}});
$('saveForm').addEventListener('submit',e=>{e.preventDefault();
  const name=$('saveName').value.trim();
  if(savingRoute){
    const result=places.saveRoute({...savingRoute,name});
    if(!result){toast('Could not save route. Check the name or available storage (50 routes maximum).');return;}
    activeRouteTemplate=result;closeSave();if(dest&&sheetOpen==='preview')renderPreview();toast('Route saved');return;
  }
  if(!saving)return;
  const p=saving;
  if(!places.saveNamed(p,name)){toast('Could not save location. Check the name or storage (50 saved places maximum).');return;}
  const stored=places.findSaved(p), current=dest&&places.findSaved(dest);
  if(dest&&stored&&current&&stored.id===current.id&&places.samePlace(stored,current)){
    const address=places.withSavedAddress({...dest,sub:stored.sub,hasStreet:stored.hasStreet},dest);
    dest.name=name;dest.sub=address.sub;dest.hasStreet=address.hasStreet;q.value=name;renderPreview();
  }
  else home();
  closeSave();toast('Location saved');
});
$('saveRemove').addEventListener('click',()=>{
  if(savingRoute){
    if(!places.removeSavedRoute(savingRoute.id)){toast('Could not remove saved route');return;}
    activeRouteTemplate=null;closeSave();if(dest&&sheetOpen==='preview')renderPreview();toast('Saved route removed');return;
  }
  if(saving){if(!places.removeSaved(saving)){toast('Could not remove saved place');return;}closeSave();if(dest&&sheetOpen==='preview')renderPreview();else home();toast('Saved place removed');}});
function renderMute() {
  $('mute').innerHTML = voice.on ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="#b3261e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
  $('mute').setAttribute('aria-label', voice.on ? 'Mute voice' : 'Turn voice on');
}
$('mute').addEventListener('click', () => { voice.set(!voice.on); renderMute(); });
function setSimButtons(x) { for (const b of $('simbar').querySelectorAll('button')) b.classList.toggle('on', +b.dataset.x === x); }
$('demoFeedback').addEventListener('click', () => openFeedback('demo'));
$('simbar').addEventListener('click', e => { const b = e.target.closest('button'); if (!b?.hasAttribute('data-x') || !drive?.sim) return; drive.glide.stop(); drive.sim.setSpeed(+b.dataset.x); setSimButtons(+b.dataset.x); });

/* ---------- trips and dashboard ---------- */
let groupsShown = [];
function openTrips(kind) {
  histKind = kind;
  if (mini) { mini.remove(); mini = null; }
  const lt = lifetime(store.byKind(kind));
  groupsShown = lt?.groups || [];
  $('trips').innerHTML = ui.trips(kind, lt, {real: store.byKind('real').length, demo: store.byKind('demo').length});
  sheet('trips');
}
$('tripsbtn').addEventListener('click', () => { dismissSearch(); if (!$('trips').classList.contains('hide')) return sheet(null); openTrips(histKind); });
$('trips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.act === 'close') sheet(null);
  if (b.dataset.kind) openTrips(b.dataset.kind);
  if (b.dataset.go) { const g = groupsShown[+b.dataset.go]; q.value = g.dest.name; show('clear', true); chooseDest({...g.dest}); }
  if (b.dataset.trip) { const t = store.get(b.dataset.trip); if (t) openReport(t, null, true); }
});

/* ---------- start ---------- */
let seen = false; try { seen = localStorage.getItem('roadlog.seenNote') === '1'; } catch (e) {}
if (!seen) show('modal', true);
$('okmodal').addEventListener('click', () => { show('modal', false); try { localStorage.setItem('roadlog.seenNote', '1'); } catch (e) {} });
store.load();
fetch('./build.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(b=>{
  if(b && /^[a-f0-9]{40}$/.test(b.commit)) {
    const el=$('buildVersion'); el.textContent='Build '+b.commit.slice(0,7); el.title=b.commit;
  }
}).catch(()=>{});
startGps();
// test hook
window.roadlog = {get drive() { return drive; }, get route() { return route; }, get routeSet() { return routeSet; }, onDriveFix: f => onDriveFix(f), social, get model() { return drive?.model; }, startDrive: demo => startDrive(demo), get S() { return S; }, map: mv.map, store, chooseDest};
