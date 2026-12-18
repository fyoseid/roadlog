// Screens for the testers map and track timing (Claude). Kept out of app.js; app.js calls
// initSocial() once and passes every GPS fix to social.fix().
import {createPresence, localBackend, loadPresenceSettings, savePresenceSettings, demoTesters, demoPosition, ageText} from './presence.js';
import {RUN_DISTANCES, trackQuery, tracksFromOsm, trackAt, nearestTrack, createRunTimer, addRun, loadBoard, saveBoard} from './track.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
const mi = m => (m / 1609.344).toFixed(m < 16093 ? 1 : 0) + ' mi';

export function initSocial({mv, $, toast, storage, getMe, overpass}) {
  let me = loadPresenceSettings(storage);
  savePresenceSettings(me, storage);
  // Each tab is its own tester on the same-device stand-in, so two tabs can see each other.
  const baseId = me.id;
  me = {...me, id: baseId + '-' + Math.random().toString(36).slice(2, 6)};
  const save = () => savePresenceSettings({...me, id: baseId}, storage);
  let demo = null, demoTimer = null, demoT0 = 0;
  const presence = createPresence({backend: localBackend(), me, onChange: () => draw()});
  function draw() {
    const now = Date.now();
    const list = presence.others().map(r => ({...r, label: r.demo ? '' : ageText(now - r.at) === 'now' ? '' : ageText(now - r.at)}));
    mv.setTesters(list);
    const n = list.length;
    $('testersCount').textContent = me.share ? (n ? `${n} other tester${n === 1 ? '' : 's'} on the map.` : 'No other testers sharing right now.') : 'Turn on sharing to see and be seen.';
  }
  setInterval(draw, 15000);
  function setDemo(on) {
    clearInterval(demoTimer); demoTimer = null;
    if (!on) { for (const d of demo || []) presence.put({id: d.id, at: 0}); demo = null; draw(); return; }
    const c = getMe() ? [getMe().lat, getMe().lon] : [mv.map.getCenter().lat, mv.map.getCenter().lng];
    demo = demoTesters(c, 4, Math.floor(c[0] * 1000) || 1); demoT0 = Date.now();
    const tick = () => { const t = (Date.now() - demoT0) / 1000; for (const d of demo) presence.put({...demoPosition(d, t), at: Date.now()}); draw(); };
    tick(); demoTimer = setInterval(tick, 2000);
  }
  function renderSettings() {
    $('testerName').value = me.name;
    $('shareToggle').setAttribute('aria-pressed', String(me.share));
    $('shareToggle').textContent = me.share ? 'Sharing my location' : 'Share my location with testers';
    $('demoTestersToggle').setAttribute('aria-pressed', String(!!demo));
    draw();
  }
  $('shareToggle').addEventListener('click', () => {
    me = {...me, share: !me.share}; presence.set({share: me.share}); save();
    if (me.share) { const f = getMe(); if (f) presence.fix(f); toast('Other testers can now see where you are.'); }
    renderSettings();
  });
  $('testerName').addEventListener('change', () => {
    me = {...me, name: $('testerName').value.trim().slice(0, 24) || 'Tester'}; presence.set({name: me.name}); save(); renderSettings();
  });
  $('demoTestersToggle').addEventListener('click', () => { setDemo(!demo); renderSettings(); });

  /* ---------- track timing ---------- */
  let tracks = [], tracksAt = null, distance = RUN_DISTANCES[0], timer = null, board = loadBoard(storage);
  const sheet = $('trackDialog');
  async function loadTracks() {
    const f = getMe();
    if (!f) { $('trackWhere').textContent = 'Waiting for your location…'; return; }
    if (tracksAt && Math.hypot(f.lat - tracksAt[0], f.lon - tracksAt[1]) < 0.05) return renderTrack();
    $('trackWhere').textContent = 'Looking for race tracks near you…';
    try { tracks = tracksFromOsm(await overpass(trackQuery([f.lat, f.lon]))); tracksAt = [f.lat, f.lon]; }
    catch { $('trackWhere').textContent = "Couldn't load the track map. Try again in a minute."; return; }
    renderTrack();
  }
  function renderTrack() {
    const f = getMe(), here = f ? trackAt([f.lat, f.lon], tracks) : null;
    if (here) $('trackWhere').innerHTML = `On <b>${esc(here.name)}</b>. Pick a distance and arm the timer.`;
    else {
      const n = f && nearestTrack([f.lat, f.lon], tracks);
      $('trackWhere').innerHTML = 'Track timing only works on a race track or drag strip, never on public roads.' +
        (n ? ` Nearest mapped track: <b>${esc(n.track.name)}</b>, ${mi(n.distanceM)} away.` : ' No mapped track within 25 miles.');
    }
    for (const b of sheet.querySelectorAll('[data-run]')) b.setAttribute('aria-pressed', String(b.dataset.run === distance.id));
    $('trackArm').disabled = !here || timer?.state.phase === 'running';
    $('trackArm').textContent = timer && ['armed', 'running'].includes(timer.state.phase) ? 'Cancel run' : 'Arm timer';
    $('trackArm').disabled = !here && !(timer && ['armed', 'running'].includes(timer.state.phase));
    renderRun(); renderBoard();
  }
  function renderRun() {
    const s = timer?.state;
    if (!s) { $('trackLive').innerHTML = ''; return; }
    const pct = Math.min(100, Math.round(100 * s.coveredM / distance.m));
    $('trackLive').innerHTML = `<div class="run-time num">${s.elapsedS.toFixed(2)}<small>s</small></div>` +
      `<div class="run-bar"><i style="width:${pct}%"></i></div><p class="report-meta">${esc(s.note)}</p>` +
      (s.splits.length ? `<p class="report-meta">${s.splits.map(x => `${esc(x.label)} ${x.s.toFixed(2)}s`).join(' · ')}</p>` : '') +
      (s.phase === 'finished' ? `<p class="report-meta">Trap speed ${s.trapMph} mph · top ${s.topMph} mph</p>` : '');
  }
  function renderBoard() {
    const list = board[distance.id] || [];
    $('trackBoard').innerHTML = list.length ? '<ol>' + list.slice(0, 10).map(r =>
      `<li><b class="num">${r.elapsedS.toFixed(2)}s</b> ${esc(r.name)} · ${esc(r.track)} · ${r.trapMph} mph</li>`).join('') + '</ol>'
      : '<p class="report-meta">No runs at this distance yet.</p>';
  }
  sheet.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.run) { if (timer?.state.phase === 'running') return; distance = RUN_DISTANCES.find(d => d.id === b.dataset.run) || distance; timer = null; renderTrack(); return; }
    if (b.id === 'trackArm') {
      if (timer && ['armed', 'running'].includes(timer.state.phase)) { timer.cancel(); renderTrack(); return; }
      timer = createRunTimer({distanceM: distance.m, tracks});
      const f = getMe(); if (f) timer.update(f);
      renderTrack(); return;
    }
    if (b.id === 'trackClose') { if (timer?.state.phase === 'running') timer.cancel(); sheet.close(); }
  });
  $('trackOpen').addEventListener('click', () => { $('layersDialog').close(); sheet.showModal(); loadTracks(); renderTrack(); });

  return {
    renderSettings,
    fix(fix) {
      presence.fix(fix);
      if (!timer || !['armed', 'running'].includes(timer.state.phase)) return;
      const before = timer.state.phase;
      timer.update(fix);
      if (timer.state.phase === 'finished') {
        board = saveBoard(addRun(board, {distanceId: distance.id, elapsedS: timer.state.elapsedS, trapMph: timer.state.trapMph,
          track: timer.state.track, name: me.name, at: Date.now()}), storage);
        toast(`${distance.label}: ${timer.state.elapsedS.toFixed(2)} s`);
      }
      if (sheet.open || before !== timer.state.phase) renderTrack();
    },
    // test hooks
    setTracks(t) { tracks = t; tracksAt = getMe() ? [getMe().lat, getMe().lon] : [0, 0]; renderTrack(); },
    get board() { return board; },
    get presence() { return presence; },
  };
}
