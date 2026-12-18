// 3D driving view (Claude). A MapLibre GL map shown over the 2D map only while driving with
// "3D" chosen in Settings: tilted, heading-up, car low on the screen so more road ahead shows.
// The 2D Leaflet map stays underneath and keeps working; if WebGL fails the app falls back to it.
import {roadlogStyle, applyVectorTheme} from './mapstyle.js';
import {trafficParts, trafficGeometry, roadSignMarkerPoint} from './mapview.js';
import {signVisual} from './road-sign-ui.js';
import {trafficSnapshot} from './ui.js';

// Leaflet zooms count 256 px tiles, MapLibre 512 px: the same view is one level lower in GL.
export const glZoom = leafletZoom => leafletZoom - 1;
// Put the car about two thirds down the screen so the road ahead fills the view.
export const lookAhead = height => ({top: Math.round(Math.max(0, height) * 0.38), bottom: 0, left: 0, right: 0});
// [lat, lon] -> [lon, lat]
export const lngLat = p => [p[1], p[0]];
export function lineFeature(coords) {
  return {type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: (coords || []).map(lngLat)}};
}
// Camera for one frame. bearing/pitch come from the shared camera rule (js/nav/camera.js).
export function frame(point, view, height) {
  return {center: lngLat(point), zoom: glZoom(view.zoom), bearing: view.bearing || 0, pitch: view.pitch ?? 45, padding: lookAhead(height)};
}
// The opening "zoom in on you": from the route overview down to the driving view.
export function introFrame(point, view, height) {
  return {...frame(point, view, height), duration: 1800, curve: 1.3, essential: true};
}

export const canUse3D = () => {
  if (!window.maplibregl) return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
};

const ROUTE_SRC = 'rl-route', DONE_SRC = 'rl-done', TRAFFIC_SRC = 'rl-traffic';
const collection = features => ({type: 'FeatureCollection', features});
// The same validated traffic runs and clipping boundary as the 2D presentation.
export function trafficFeatures(route, enabled, alongM) {
  if (!enabled) return collection([]);
  return collection(trafficParts(route, alongM).filter(p => !Number.isFinite(alongM) || p.toM > alongM).map(part => ({
    ...lineFeature(trafficGeometry(route, part, Number.isFinite(alongM) ? alongM : part.fromM)),
    properties: {color: part.color, level: part.level}
  })));
}
export function signMarkers(signs, route) {
  return (signs || []).flatMap(sign => {
    const visual = signVisual(sign?.type), point = roadSignMarkerPoint(sign, route);
    return visual && point ? [{point, html: visual.html, title: 'Mapped ' + visual.label.toLowerCase() +
      (sign.type === 'level_crossing' && sign.gates === true ? ' · mapped gates' : '') + ' (not live)'}] : [];
  });
}
export function reportMarkers(list) {
  return (list || []).filter(r => Number.isFinite(r?.lat) && Math.abs(r.lat) <= 90 &&
    Number.isFinite(r.lon) && Math.abs(r.lon) <= 180).map(r => ({
      point: [r.lat, r.lon], id: r.id, icon: r.icon, title: r.title
    }));
}
const carHtml = '<svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true"><ellipse cx="22" cy="26" rx="13" ry="7" fill="#0006"/>' +
  '<path d="M22 5l12 30-12-7-12 7z" fill="#fff" stroke="#0b1220" stroke-width="2" stroke-linejoin="round"/><path d="M22 10l8.5 21.5L22 26.5z" fill="#2f6fed"/></svg>';

export function createDrive3D(container, {theme = 'day', onFail = () => {}} = {}) {
  let gl = null, ready = false, dayStyle = null, car = null, dest = null, heading = 0, failed = false;
  let pending = [], current = theme, routeColor = '#2f6fed';
  let traffic = collection([]), trafficKey = null, signs = [], reports = [], reportTap;
  let signPins = [], reportPins = [], visible = {signs: true, reports: true};
  let generation = 0, initializing = null;
  const active = () => !container.classList.contains('hide') && !failed;
  const clearPins = pins => { for (const marker of pins) marker.remove(); return []; };
  function renderTraffic() {
    if (!ready || !active()) return;
    gl.getSource(TRAFFIC_SRC).setData(traffic);
    gl.setPaintProperty('rl-route', 'line-color', traffic.features.length ? '#8a97a7' : routeColor);
  }
  function renderPins(key) {
    if (key === 'signs') signPins = clearPins(signPins); else reportPins = clearPins(reportPins);
    if (!ready || !active() || !visible[key]) return;
    const markers = key === 'signs' ? signs : reports;
    for (const m of markers) {
      const el = document.createElement(key === 'signs' ? 'div' : 'button');
      el.title = m.title || '';
      el.setAttribute('aria-label', m.title || '');
      if (key === 'signs') {
        el.className = 'road-symbol road-symbol3d';
        el.innerHTML = m.html; // static signVisual markup only
      } else {
        el.type = 'button'; el.className = 'report-pin report-pin3d';
        const icon = document.createElement('span'); icon.textContent = m.icon; el.append(icon);
        el.addEventListener('click', () => { if (active() && visible.reports) reportTap?.(m.id); });
      }
      const marker = new window.maplibregl.Marker({element: el, anchor: 'center'}).setLngLat(lngLat(m.point)).addTo(gl);
      (key === 'signs' ? signPins : reportPins).push(marker);
    }
  }
  function refreshOverlay(key) {
    if (!ready || !active()) return;
    try { if (key === 'traffic') renderTraffic(); else renderPins(key); } catch (e) { fail(e); }
  }
  const run = fn => { if (!active()) return; if (ready) { try { fn(); } catch (e) { fail(e); } } else if (!failed && active()) pending.push(fn); };
  const fail = e => { if (failed) return; failed = true; pending = []; try { signPins = clearPins(signPins); reportPins = clearPins(reportPins); gl?.remove(); } catch {} gl = null; ready = false; container.classList.add('hide'); onFail(e); };

  function ensure() {
    if (gl || failed) return Promise.resolve(!failed);
    if (!initializing) initializing = initialize().catch(e => { fail(e); return false; }).finally(() => { initializing = null; });
    return initializing;
  }
  async function initialize() {
    if (gl || failed) return !failed;
    if (!canUse3D()) { fail(new Error('no WebGL')); return false; }
    try { dayStyle = await roadlogStyle(); } catch (e) { fail(e); return false; }
    gl = new window.maplibregl.Map({container, style: structuredClone(dayStyle), interactive: false, attributionControl: {compact: true},
      pitch: 45, zoom: 15, center: [-98.35, 39.5], maxPitch: 70, fadeDuration: 0});
    gl.on('error', e => { if (!ready) fail(e?.error || e); });
    gl.on('webglcontextlost', () => fail(new Error('WebGL context lost')));
    gl.once('load', () => {
      gl.addSource(DONE_SRC, {type: 'geojson', data: lineFeature([])});
      gl.addSource(ROUTE_SRC, {type: 'geojson', data: lineFeature([])});
      gl.addSource(TRAFFIC_SRC, {type: 'geojson', data: collection([])});
      gl.addLayer({id: 'rl-done', type: 'line', source: DONE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': '#9aa3b2', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 18, 14], 'line-opacity': .75}});
      gl.addLayer({id: 'rl-route-case', type: 'line', source: ROUTE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': '#0b1f4d', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 18, 24]}});
      gl.addLayer({id: 'rl-route', type: 'line', source: ROUTE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': routeColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4.5, 18, 16]}});
      gl.addLayer({id: 'rl-traffic', type: 'line', source: TRAFFIC_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4.5, 18, 16]}});
      ready = true;
      setTheme(current);
      const queued = pending; pending = [];
      for (const fn of queued) run(fn);
      for (const key of ['traffic', 'signs', 'reports']) refreshOverlay(key);
    });
    return true;
  }
  function setTheme(next) {
    current = next;
    if (!ready || !dayStyle) return;
    try { applyVectorTheme(gl, dayStyle, next); } catch (e) { fail(e); }
  }
  return {
    get active() { return active(); },
    get failed() { return failed; },
    async show(route, destination) {
      const owner = ++generation;
      container.classList.remove('hide');
      traffic = collection([]); trafficKey = null; signs = [];
      pending = [];
      refreshOverlay('traffic'); refreshOverlay('signs'); refreshOverlay('reports');
      run(() => {
        gl.getSource(ROUTE_SRC).setData(lineFeature(route?.coords || route?.geometry));
        gl.getSource(DONE_SRC).setData(lineFeature([]));
        dest?.remove(); dest = null;
        if (destination) {
          const el = document.createElement('div'); el.className = 'pinm';
          dest = new window.maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([destination.lon, destination.lat]).addTo(gl);
        }
      });
      if (!(await ensure()) || owner !== generation || !active()) return false;
      gl.resize();
      return true;
    },
    hide() {
      generation++; container.classList.add('hide'); pending = [];
      car?.remove(); car = null; dest?.remove(); dest = null;
      signPins = clearPins(signPins); reportPins = clearPins(reportPins);
      signs = []; traffic = collection([]); trafficKey = null;
    },
    setTrafficPresentation(route, enabled, alongM) {
      if (!active()) return;
      const snapshot = enabled ? trafficSnapshot(route, alongM) : null;
      const key = [route, !!enabled, enabled ? alongM : null, snapshot];
      if (trafficKey && key.every((v, i) => Object.is(v, trafficKey[i]))) return;
      trafficKey = key;
      traffic = trafficFeatures(route, enabled, alongM);
      refreshOverlay('traffic');
    },
    setRoadSigns(list, route) { signs = signMarkers(list, route); refreshOverlay('signs'); },
    setReports(list, onTap) { reports = reportMarkers(list); reportTap = onTap; refreshOverlay('reports'); },
    setLayerVisible(key, on) {
      if (!(key in visible) || visible[key] === !!on) return;
      visible[key] = !!on; refreshOverlay(key);
    },
    setTheme,
    setRouteColor(color) { routeColor = color; refreshOverlay('traffic'); },
    setProgress(left, done) {
      run(() => { gl.getSource(ROUTE_SRC).setData(lineFeature(left)); gl.getSource(DONE_SRC).setData(lineFeature(done)); });
    },
    moveMe(point, hdg) {
      if (!point) return;
      if (Number.isFinite(hdg)) heading = hdg;
      run(() => {
        if (!car) {
          const el = document.createElement('div'); el.className = 'car3d'; el.innerHTML = carHtml;
          car = new window.maplibregl.Marker({element: el, rotationAlignment: 'map', pitchAlignment: 'map'}).setLngLat(lngLat(point)).addTo(gl);
        } else car.setLngLat(lngLat(point));
        car.setRotation(heading);
      });
    },
    // Follow the car. `intro` flies in from the overview the first time.
    follow(point, view, {intro = false, animate = true} = {}) {
      if (!point || !view) return;
      run(() => {
        const h = container.clientHeight || window.innerHeight;
        if (intro) gl.flyTo(introFrame(point, view, h));
        else if (animate) gl.easeTo({...frame(point, view, h), duration: 900, easing: t => t});
        else gl.jumpTo(frame(point, view, h));
      });
    },
    overview(route) {
      const c = route?.coords || route?.geometry;
      if (!c?.length) return;
      run(() => {
        const b = new window.maplibregl.LngLatBounds();
        for (const p of c) b.extend(lngLat(p));
        gl.jumpTo({...gl.cameraForBounds(b, {padding: 60}), pitch: 0, bearing: 0});
      });
    },
  };
}
