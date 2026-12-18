// 3D driving view (Claude). A MapLibre GL map shown over the 2D map only while driving with
// "3D" chosen in Settings: tilted, heading-up, car low on the screen so more road ahead shows.
// The 2D Leaflet map stays underneath and keeps working; if WebGL fails the app falls back to it.
import {roadlogStyle, applyVectorTheme} from './mapstyle.js';

// Leaflet zooms count 256 px tiles, MapLibre 512 px: the same view is one level lower in GL.
export const glZoom = leafletZoom => leafletZoom - 1;
// Put the car about 72% of the way down the part of the screen the driving panel leaves open,
// so the road ahead fills the view and the car never hides behind the panel.
export const lookAhead = (height, bottom = 0) => {
  const b = Math.max(0, Math.min(bottom, height * 0.6)), open = Math.max(0, height - b);
  return {top: Math.round(open * 0.44), bottom: Math.round(b), left: 0, right: 0};
};
// [lat, lon] -> [lon, lat]
export const lngLat = p => [p[1], p[0]];
export function lineFeature(coords) {
  return {type: 'Feature', properties: {}, geometry: {type: 'LineString', coordinates: (coords || []).map(lngLat)}};
}
// Apple-style close-up: the 3D view sits closer and steeper than the shared camera rule's 2D zoom.
export const CLOSE = Object.freeze({zoomBoost: 1.4, pitchBoost: 18, maxPitch: 68, minPitch: 52});
// Camera for one frame. bearing/pitch come from the shared camera rule (js/nav/camera.js).
export function frame(point, view, height, bottom = 0) {
  const pitch = Math.max(CLOSE.minPitch, Math.min(CLOSE.maxPitch, (view.pitch ?? 45) + CLOSE.pitchBoost));
  return {center: lngLat(point), zoom: glZoom(view.zoom) + CLOSE.zoomBoost, bearing: view.bearing || 0, pitch, padding: lookAhead(height, bottom)};
}
// The opening "zoom in on you": from the route overview down to the driving view.
export function introFrame(point, view, height, bottom = 0) {
  return {...frame(point, view, height, bottom), duration: 1800, curve: 1.3, essential: true};
}

export const canUse3D = () => {
  if (!window.maplibregl) return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
};

const ROUTE_SRC = 'rl-route', DONE_SRC = 'rl-done';
const carHtml = '<svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true"><ellipse cx="22" cy="26" rx="13" ry="7" fill="#0006"/>' +
  '<path d="M22 5l12 30-12-7-12 7z" fill="#fff" stroke="#0b1220" stroke-width="2" stroke-linejoin="round"/><path d="M22 10l8.5 21.5L22 26.5z" fill="#2f6fed"/></svg>';

export function createDrive3D(container, {theme = 'day', onFail = () => {}, onUserMove = () => {}, insetBottom = () => 0} = {}) {
  let gl = null, ready = false, dayStyle = null, car = null, dest = null, heading = 0, failed = false;
  let pending = [], current = theme, routeColor = '#2f6fed';
  const run = fn => { if (ready) { try { fn(); } catch (e) { fail(e); } } else pending.push(fn); };
  const fail = e => { if (failed) return; failed = true; try { gl?.remove(); } catch {} gl = null; ready = false; container.classList.add('hide'); onFail(e); };

  async function ensure() {
    if (gl || failed) return !failed;
    if (!canUse3D()) { fail(new Error('no WebGL')); return false; }
    try { dayStyle = await roadlogStyle(); } catch (e) { fail(e); return false; }
    gl = new window.maplibregl.Map({container, style: structuredClone(dayStyle), interactive: true, dragRotate: true, touchPitch: true, attributionControl: {compact: true},
      pitch: 45, zoom: 15, center: [-98.35, 39.5], maxPitch: 75, fadeDuration: 0});
    gl.on('error', e => { if (!ready) fail(e?.error || e); });
    gl.on('webglcontextlost', () => fail(new Error('WebGL context lost')));
    // The driver dragged, pinched, twisted or tilted the map: stop following until Re-center.
    for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) gl.on(ev, e => { if (e?.originalEvent) onUserMove(ev); });
    gl.once('load', () => {
      gl.addSource(DONE_SRC, {type: 'geojson', data: lineFeature([])});
      gl.addSource(ROUTE_SRC, {type: 'geojson', data: lineFeature([])});
      gl.addLayer({id: 'rl-done', type: 'line', source: DONE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': '#9aa3b2', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 18, 14], 'line-opacity': .75}});
      gl.addLayer({id: 'rl-route-case', type: 'line', source: ROUTE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': '#0b1f4d', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 18, 24]}});
      gl.addLayer({id: 'rl-route', type: 'line', source: ROUTE_SRC, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': routeColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4.5, 18, 16]}});
      ready = true;
      setTheme(current);
      const queued = pending; pending = [];
      for (const fn of queued) run(fn);
    });
    return true;
  }
  function setTheme(next) {
    current = next;
    if (!ready || !dayStyle) return;
    try { applyVectorTheme(gl, dayStyle, next); } catch (e) { fail(e); }
  }
  return {
    get active() { return !container.classList.contains('hide') && !failed; },
    get failed() { return failed; },
    async show(route, destination) {
      container.classList.remove('hide');
      if (!(await ensure())) return false;
      gl.resize();
      run(() => {
        gl.getSource(ROUTE_SRC).setData(lineFeature(route?.coords || route?.geometry));
        gl.getSource(DONE_SRC).setData(lineFeature([]));
        dest?.remove(); dest = null;
        if (destination) {
          const el = document.createElement('div'); el.className = 'pinm';
          dest = new window.maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([destination.lon, destination.lat]).addTo(gl);
        }
      });
      return true;
    },
    hide() { container.classList.add('hide'); car?.remove(); car = null; dest?.remove(); dest = null; },
    setTheme,
    setRouteColor(color) { routeColor = color; run(() => gl.setPaintProperty('rl-route', 'line-color', color)); },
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
        const h = container.clientHeight || window.innerHeight, b = insetBottom();
        if (intro) gl.flyTo(introFrame(point, view, h, b));
        else if (animate) gl.easeTo({...frame(point, view, h, b), duration: 900, easing: t => t});
        else gl.jumpTo(frame(point, view, h, b));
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
