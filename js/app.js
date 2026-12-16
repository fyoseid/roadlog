// Roadlog: wires the modules together. Screens: search -> preview -> driving -> report; plus trips.
import {NAV} from './config.js';
import {hav, snap} from './geo.js';
import * as store from './store.js';
import {destinationStats, timePattern, lifetime, near} from './stats.js';
import * as routing from './routing.js';
import {createSession} from './trip.js';
import {createSim} from './sim.js';
import {createMapView, miniMap} from './mapview.js';
import {voice} from './voice.js';
import * as ui from './ui.js';
import * as f from './format.js';

const $ = id => document.getElementById(id);
const show = (id, on) => $(id).classList.toggle('hide', !on);
const mv = createMapView('map');
const hudEl = {arrow: $('arrow'), bdist: $('bdist'), binstr: $('binstr'), bthen: $('bthen'), spd: $('spd'), nleft: $('nleft'), nsub: $('nsub'), hud2: $('hud2')};

let me = null;          // latest real GPS position
let dest = null, route = null, routeOrigin = null;
let drive = null;       // the trip in progress
let follow = true, gpsDenied = false, firstFix = true, wakeLock = null, mini = null, histKind = 'real';

let toastT;
function toast(msg, ms = 3500) { const t = $('toast'); t.textContent = msg; t.classList.remove('hide'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hide'), ms); }
function sheet(id) { for (const s of ['preview', 'trips', 'report']) show(s, s === id); placeFabs(); }
function placeFabs() {
  const open = ['preview', 'trips', 'report'].find(s => !$(s).classList.contains('hide'));
  const h = open ? $(open).offsetHeight : 0;
  show('fabs', !drive && h < innerHeight * 0.6); // a tall sheet covers the buttons, so hide them
  $('fabs').style.bottom = open ? (h + 14) + 'px' : '';
}
window.addEventListener('resize', placeFabs);

/* ---------- GPS ---------- */
function startGps() {
  if (!('geolocation' in navigator)) { gpsDenied = true; return; }
  navigator.geolocation.watchPosition(pos => {
    const c = pos.coords;
    const fix = {lat: c.latitude, lon: c.longitude, acc: c.accuracy, speed: c.speed, t: pos.timestamp || Date.now()};
    me = fix;
    if (drive && !drive.demo) return onDriveFix(fix);
    if (drive) return; // demo owns the car icon
    mv.setMe([fix.lat, fix.lon], fix.acc);
    if (firstFix && !dest) { mv.map.setView([fix.lat, fix.lon], 15); firstFix = false; }
  }, err => { if (err.code === 1) { gpsDenied = true; toast('Location is off. You can still plan routes and try a demo drive.', 5000); } },
  {enableHighAccuracy: true, maximumAge: 1000, timeout: 20000});
}

/* ---------- search ---------- */
let searchT, seq = 0, shown = [];
const q = $('q');
q.addEventListener('input', () => {
  const v = q.value.trim(); show('clear', v.length > 0); clearTimeout(searchT);
  if (v.length < 3) return savedPlaces(v);
  searchT = setTimeout(() => search(v, false), 400);
});
q.addEventListener('focus', () => { if (q.value.trim().length < 3) savedPlaces(q.value.trim()); });
q.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(searchT); const v = q.value.trim(); if (v) search(v, true); } if (e.key === 'Escape') show('results', false); });
$('clear').addEventListener('click', () => { q.value = ''; show('clear', false); show('results', false); if (!drive) clearRoute(); q.focus(); });

function results(items, note) {
  shown = items;
  const icon = h => h ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#13665f" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="#5d6967"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z"/></svg>';
  $('results').innerHTML = (note ? `<div class="note">${f.esc(note)}</div>` : '') +
    items.map((it, i) => `<button data-i="${i}" role="option"><span class="pin${it.hist ? ' hist' : ''}">${icon(it.hist)}</span><span><b>${f.esc(it.name)}</b><small>${f.esc(it.line ?? it.sub)}</small></span></button>`).join('');
  show('results', items.length > 0 || !!note);
}
function savedPlaces(v) {
  const real = lifetime(store.byKind('real'))?.groups || [], demo = lifetime(store.byKind('demo'))?.groups || [];
  const demoOnly = demo.filter(g => !real.some(r => near(r.trips[0], g.dest.lat, g.dest.lon)));
  const items = [...real.map(g => ({g, demo: false})), ...demoOnly.map(g => ({g, demo: true}))]
    .filter(({g}) => !v || g.dest.name.toLowerCase().includes(v.toLowerCase())).slice(0, 6)
    .map(({g, demo}) => {
      const last = g.trips.reduce((a, b) => b.arrivedAt > a.arrivedAt ? b : a);
      return {...g.dest, hist: true, line: demo ? `Demo drives only · ${g.trips.length}` : `${g.trips.length} trip${g.trips.length > 1 ? 's' : ''} · last ${f.dur(store.tripDuration(last))} · ${f.date(last.arrivedAt)}`};
    });
  if (!items.length) return show('results', false);
  results(items, 'Places you\'ve driven to');
}
async function search(v, explicit) {
  const my = ++seq;
  results([], 'Searching…');
  const c = me ? [me.lat, me.lon] : [mv.map.getCenter().lat, mv.map.getCenter().lng];
  try {
    const items = await routing.search(v, c, explicit);
    if (my !== seq) return;
    const saved = lifetime(store.byKind('real'))?.groups || [];
    for (const it of items) { const g = saved.find(g => near(g.trips[0], it.lat, it.lon)); if (g) { it.hist = true; it.line = `${it.sub ? it.sub + ' · ' : ''}${g.trips.length} past trip${g.trips.length > 1 ? 's' : ''}`; } }
    results(items, items.length ? '' : 'No places found. Try adding a city or state.');
  } catch (e) { if (my === seq) results([], explicit ? 'Search isn\'t reachable right now. Check your connection.' : 'Search isn\'t reachable right now. Press Enter to try a backup search.'); }
}
$('results').addEventListener('click', e => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  const it = shown[+b.dataset.i];
  show('results', false); q.blur(); q.value = it.name; show('clear', true);
  chooseDest({name: it.name, sub: it.sub, lat: it.lat, lon: it.lon});
});

/* ---------- preview: route estimate + destination intelligence ---------- */
function startPoint() { return me ? {ll: [me.lat, me.lon], real: true} : {ll: [mv.map.getCenter().lat, mv.map.getCenter().lng], real: false}; }
function renderPreview(extra = {}) {
  const sp = routeOrigin || startPoint();
  const hist = destinationStats(store.byKind('real'), dest.lat, dest.lon);
  const demoHere = store.byKind('demo').filter(t => near(t, dest.lat, dest.lon)).length;
  $('preview').innerHTML = ui.preview({dest, route, startReal: sp.real, hist, pattern: timePattern(hist), demoHere,
    gpsNote: sp.real ? '' : (gpsDenied ? 'Location is off, so this route starts from the middle of the map. Turn on location to navigate for real.' : 'Waiting for your location, so this route starts from the middle of the map.'), ...extra});
  placeFabs();
}
async function chooseDest(d) {
  dest = d; route = null; routeOrigin = startPoint();
  mv.setDest(d); mv.drawRoute(null);
  renderPreview(); sheet('preview');
  try {
    const r = await routing.route(routeOrigin.ll, [d.lat, d.lon]);
    if (dest !== d) return;
    route = r; mv.drawRoute(r); renderPreview(); mv.fit($('preview').offsetHeight);
  } catch (e) {
    if (dest !== d) return;
    renderPreview({error: e.message === 'noroute' ? 'No driving route found to this place.' : 'The route service isn\'t reachable right now.'});
  }
}
function clearRoute() { route = null; dest = null; routeOrigin = null; mv.drawRoute(null); mv.setDest(null); sheet(null); }
$('preview').addEventListener('click', e => {
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'close') { clearRoute(); q.value = ''; show('clear', false); }
  if (a === 'retry' && dest) chooseDest(dest);
  if (a === 'start') startDrive(false);
  if (a === 'demo') startDrive(true);
});

/* ---------- driving ---------- */
async function startDrive(demo) {
  if (drive || !route || !dest) return; // guard: a second tap must not start a second trip
  const kind = demo ? 'demo' : 'real';
  const hist = destinationStats(store.byKind(kind), dest.lat, dest.lon);
  let sim = null;
  if (demo) sim = createSim(route, fix => onDriveFix(fix), 4);
  const clock = demo ? () => sim.t : () => Date.now();
  const origin = {lat: +routeOrigin.ll[0].toFixed(5), lon: +routeOrigin.ll[1].toFixed(5), label: demo ? 'Demo start' : 'Your location'};
  drive = {demo, sim, hist, session: createSession({kind, route, dest, origin, clock}), off: 0, lastReroute: 0, route};
  for (const s of route.steps) s.said = {};
  sheet(null); show('results', false);
  show('top', false); show('fabs', false); show('banner', true); show('navbar', true); show('mute', true); renderMute();
  follow = true; show('recenter', false);
  mv.setNavMode(true);
  if (demo) { show('simbar', true); setSimButtons(4); sim.start(); }
  else if (me) onDriveFix({...me, t: Date.now()});
  voice.say(routing.stepText(route.steps[0], dest.name));
  mv.map.setView(demo ? route.coords[0] : [me.lat, me.lon], 17);
  try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
}
document.addEventListener('visibilitychange', async () => { if (drive && document.visibilityState === 'visible' && navigator.wakeLock) try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {} });

function onDriveFix(fix) {
  if (!drive) return;
  const r = drive.route;
  drive.session.push(fix);
  const live = drive.session.live();
  const p = [fix.lat, fix.lon];
  mv.setMe(p, null, live.heading);
  const sn = snap(r, p);
  mv.setProgress(r, sn.i, p);
  if (follow) {
    const z = live.currentMs > 25 ? 15 : live.currentMs > 14 ? 16 : 17;
    if (mv.map.getZoom() !== z) mv.map.setView(p, z, {animate: true}); else mv.map.panTo(p, {animate: !drive.demo || drive.sim.x < 12, duration: .5});
  }
  const total = r.cum[r.cum.length - 1];
  const remaining = Math.max(0, total - sn.along);
  if (hav(p, [dest.lat, dest.lon]) < NAV.arriveRadiusM || (remaining < 25 && sn.dist < 40)) return arrive();
  // off route: only for real drives with decent GPS
  if (!drive.demo && fix.acc < 40 && sn.dist > NAV.offRouteM) drive.off++; else drive.off = 0;
  if (drive.off >= NAV.offRouteFixes && Date.now() - drive.lastReroute > NAV.rerouteCooldownMs) reroute(p);

  let i = r.steps.findIndex((s, k) => k > 0 && s.at > sn.along + 8); if (i < 0) i = r.steps.length - 1;
  const step = r.steps[i], toTurn = Math.max(0, step.at - sn.along);
  const leftS = r.duration * (total ? remaining / total : 0);
  ui.hud(hudEl, {step, next: r.steps[i + 1], toTurn, leftS, remainingM: remaining, live, demo: drive.demo, simX: drive.sim?.x || 1, hist: drive.hist, destName: dest.name});
  // voice: an early heads-up, then at the turn
  const v = Math.max(live.currentMs || 0, 8), far = Math.max(400, v * 30);
  if (toTurn < far && toTurn > 150 && !step.said.far && step.dist !== 0) { step.said.far = 1; voice.say(`In ${routing.spokenDist(toTurn)}, ${routing.stepText(step, dest.name)}`); }
  if (toTurn <= Math.max(60, v * 6) && !step.said.now) { step.said.now = step.said.far = 1; voice.say(routing.stepText(step, dest.name)); }
}
async function reroute(p) {
  drive.lastReroute = Date.now(); drive.off = 0;
  toast('Finding a new route…', 2000);
  try { const r = await routing.route(p, [dest.lat, dest.lon], 1); if (!drive) return; drive.route = r; route = r; mv.drawRoute(r); voice.say('Route updated'); }
  catch (e) { toast('Could not update the route. It will try again.'); }
}
function endUi() {
  if (drive?.sim) drive.sim.stop();
  try { wakeLock?.release(); } catch (e) {} wakeLock = null;
  for (const id of ['banner', 'navbar', 'mute', 'recenter', 'simbar']) show(id, false);
  show('top', true); show('fabs', true);
  mv.setNavMode(false);
  if (drive?.demo) { mv.clearMe(); if (me) mv.setMe([me.lat, me.lon], me.acc); }
}
function arrive() {
  const d = drive;
  const trip = d.session.finish();
  const before = destinationStats(store.byKind(trip.kind), dest.lat, dest.lon); // history before this trip
  if (!store.add(trip)) toast('Could not save on this phone (storage is off).');
  endUi(); drive = null;
  voice.say('You have arrived');
  mv.drawRoute(null);
  openReport(trip, before, false);
}
function openReport(trip, before, fromHistory) {
  if (mini) { mini.remove(); mini = null; }
  $('report').innerHTML = ui.report(trip, {before, fromHistory});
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
  endUi(); drive = null; voice.stop();
  toast('Trip ended early, so it wasn\'t saved. Trips save when you arrive.', 4000);
  if (route && dest) { mv.drawRoute(route); renderPreview(); sheet('preview'); mv.fit($('preview').offsetHeight); }
});
mv.map.on('dragstart', () => { if (drive) { follow = false; show('recenter', true); } });
$('recenter').addEventListener('click', () => { follow = true; show('recenter', false); const l = drive?.session.tracker.last; if (l) mv.map.setView([l.lat, l.lon], 17); });
$('locbtn').addEventListener('click', () => {
  if (me) mv.map.setView([me.lat, me.lon], 16);
  else toast(gpsDenied ? 'Location is off. Turn it on in your browser settings for this site.' : 'Looking for your location…', 5000);
});
function renderMute() {
  $('mute').innerHTML = voice.on ? '<svg viewBox="0 0 24 24" fill="none" stroke="#0b3d3a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="#b3261e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
  $('mute').setAttribute('aria-label', voice.on ? 'Mute voice' : 'Turn voice on');
}
$('mute').addEventListener('click', () => { voice.set(!voice.on); renderMute(); });
function setSimButtons(x) { for (const b of $('simbar').querySelectorAll('button')) b.classList.toggle('on', +b.dataset.x === x); }
$('simbar').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || !drive?.sim) return; drive.sim.setSpeed(+b.dataset.x); setSimButtons(+b.dataset.x); });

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
$('tripsbtn').addEventListener('click', () => { show('results', false); if (!$('trips').classList.contains('hide')) return sheet(null); openTrips(histKind); });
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
startGps();
// test hook
window.roadlog = {get drive() { return drive; }, get route() { return route; }, store, chooseDest};
