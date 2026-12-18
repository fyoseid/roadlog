// Everything Leaflet: the main map, markers, the route line and the small report map.
import {SERVICES} from './config.js';
import {roadlogStyle, applyVectorTheme} from './mapstyle.js';
import {signVisual} from './road-sign-ui.js';
import {pointAt, hav, bearing} from './geo.js';
import {createCamera} from './nav/camera.js';
import {trafficSnapshot} from './ui.js';
import {createGlide, GLIDE} from './nav/glide.js';

const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://project-osrm.org">OSRM</a> · <a href="https://photon.komoot.io">Photon</a>';
const VECTOR_ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/">OpenMapTiles</a> · ' + ATTR;
const hasWebGL = () => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } };
const carSvg = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#0b1f4d" stroke="#fff" stroke-width="3"/><path d="M17 7l7 17-7-4-7 4z" fill="#fff"/></svg>';

// The engine's optional display capability is loaded only when the stacked engine is present.
// A standalone UI draft or a failed module load can still draw the raw GPS position.
export async function loadMarkerSelector(engine, load = () => import('./nav/display.js')) {
  if (typeof engine?.snapToRoad !== 'function') return null;
  try {
    const mod = await load();
    return typeof mod?.markerPosition === 'function' ? mod.markerPosition : null;
  } catch { return null; }
}

// Presentation only: do not feed the chosen point back into navigation or trip recording.
export function driveMarkerPoint(state, fix, road, select, demo = false) {
  const valid = point => Array.isArray(point) && point.length === 2 &&
    Number.isFinite(point[0]) && Math.abs(point[0]) <= 90 &&
    Number.isFinite(point[1]) && Math.abs(point[1]) <= 180;
  const raw = [fix?.lat, fix?.lon];
  if (!valid(raw)) return null;
  if (state?.gps !== 'ok' || !state.fixAccepted || typeof select !== 'function') return raw;
  const roadSnap = !demo && state.routeState !== 'on_route' ? (road?.snap?.(fix) ?? null) : null;
  const point = select(state, fix, roadSnap)?.point;
  return valid(point) ? point : raw;
}

// One presentation camera per drive. Use real render time even during accelerated
// demos, and cap a gap to one second so GPS recovery cannot jump several zoom levels.
export function createDriveCamera() {
  const cam = createCamera();
  let clock = 0, last = null, view = cam.update({speedMps:0, stepType:'depart', t:clock}), zoom = view.zoom;
  return {
    get zoom() { return zoom; },
    // Full view for the 3D map: zoom, heading-up bearing and tilt.
    get view() { return view; },
    update(state, fix, live, route, now) {
      if (!state?.fixAccepted || state.gps !== 'ok' || !Number.isFinite(now)) return zoom;
      if (last !== null && now < last) return zoom;
      clock += last === null ? 0 : Math.min(1000, now-last);
      last = now;
      const onRoute = state.routeState === 'on_route';
      const step = onRoute ? state.step : null;
      const speedMps = Number.isFinite(fix?.speed) && fix.speed >= 0 && fix.speed <= 67 ? fix.speed :
        Number.isFinite(live?.currentMs) && live.currentMs >= 0 && live.currentMs <= 67 ? live.currentMs : 0;
      const heading = Number.isFinite(fix?.heading) ? fix.heading : live?.heading;
      const i = state.segIndex, geometry = route?.geometry;
      const routeBearing = onRoute && Number.isInteger(i) && geometry?.[i] && geometry?.[i+1] ?
        bearing(geometry[i], geometry[i+1]) : undefined;
      view = cam.update({speedMps, heading, toManeuverM:onRoute ? state.toManeuverM : undefined,
        stepType:step?.type ?? 'continue', modifier:step?.modifier ?? step?.mod, routeBearing, t:clock});
      zoom = view.zoom;
      return zoom;
    }
  };
}

export function followDriveCamera(map, point, zoom, animatePan = true) {
  if (!point || !Number.isFinite(zoom)) return;
  if (Math.abs(map.getZoom() - zoom) > 0.001) map.setView(point, zoom, {animate:true});
  else map.panTo(point, {animate:animatePan, duration:.5});
}

// One presentation-only animation per drive. Time is anchored to the accepted
// fix's navigator-adjusted age, on a monotonic render clock (also works in demos).
// The engine bounds extrapolation; never pass its draw position back to navigation.
export function createDriveGlide({draw, now = () => performance.now(),
  request = cb => requestAnimationFrame(cb), cancel = id => cancelAnimationFrame(id),
  active = () => true}) {
  const glide = createGlide();
  let route = null, frame = null, generation = 0;
  function cancelPending() {
    generation++;
    if (frame !== null) cancel(frame);
    frame = null;
  }
  function setRoute(next) { cancelPending(); route = next; glide.setRoute(route); }
  function stop() { setRoute(route); }
  function update(state, fix, speedMps, fallback, demoRate = 1) {
    cancelPending();
    // Retain the established close-match display filter and road/raw fallback.
    const age = state?.fixAgeMs;
    const horizon = GLIDE.maxAheadS * 1000;
    if (!active() || !route || !state?.fixAccepted || state.gps !== 'ok' ||
        state.routeState !== 'on_route' || !Number.isFinite(state.alongM) ||
        !Array.isArray(fallback) || fallback !== state.snapped ||
        !Number.isFinite(fix?.t) || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon) ||
        !Number.isFinite(age) || age < 0 || age >= horizon) {
      stop();
      return fallback;
    }
    const received = now();
    const rate = Number.isFinite(demoRate) && demoRate >= 1 ? demoRate : 1;
    const t = received - age;
    glide.fix({lat: fix.lat, lon: fix.lon, speedMps, t, alongM: state.alongM});
    const pointAtTime = elapsed => {
      const p = glide.at(received + Math.max(0, elapsed) * rate);
      return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? [p.lat, p.lon] : fallback;
    };
    const token = generation;
    const remaining = (horizon - age) / rate;
    const tick = () => {
      // A cancelled callback must not affect a replacement route, fix, or drive.
      if (token !== generation) return;
      frame = null;
      if (!active()) { stop(); return; }
      const elapsed = now() - received;
      draw(pointAtTime(Math.min(elapsed, remaining)));
      if (elapsed < remaining) frame = request(tick);
    };
    if (Number.isFinite(speedMps) && speedMps > 0 && state.alongM < route.cumM.at(-1)) frame = request(tick);
    return pointAtTime(0);
  }
  return {setRoute, stop, update};
}

// One-way failover: never repeatedly initialize a failing WebGL context.
export function startVectorBasemap({loadStyle, mount, remove, onReady, onFallback, timeoutMs=10000}) {
  let layer=null, failed=false, ready=false;
  const fail=()=>{
    if(failed)return;
    failed=true;clearTimeout(timer);
    if(layer) { try { remove(layer); } catch {} }
    onFallback();
  };
  const timer=setTimeout(fail,timeoutMs);
  Promise.resolve().then(loadStyle).then(style=>{
    if(failed)return;
    layer=mount(style);
    const gl=layer.getMaplibreMap();
    const loaded=()=>{
      if(failed||ready)return;
      ready=true;clearTimeout(timer);onReady(gl);
    };
    gl.on('load',loaded);
    // An initial error may prevent load from ever firing. After load, a
    // context loss still requires failover; individual tile errors can recover.
    gl.on('error',()=>{if(!ready)fail();});
    gl.on('webglcontextlost',fail);
    if(gl.loaded?.())loaded();
  }).catch(fail);
  return {fail};
}

// Use the provider's distance runs, not guessed congestion from GPS speed.
const TRAFFIC_COLORS={low:'#16884b',moderate:'#e4a11b',heavy:'#d94e34',severe:'#8e264d',unknown:'#8a97a7'};
export function trafficParts(route, alongM) {
  const live=trafficSnapshot(route,alongM), runs=live?.traffic??route?.traffic;
  if(!route?.trafficAware||!Array.isArray(runs)||!Array.isArray(route.cum)||!Array.isArray(route.coords)||route.cum.length<2||route.cum.length!==route.coords.length)return [];
  const total=route.cum.at(-1);
  return runs.filter(s=>s&&Number.isFinite(s.toM)).map(s=>live?{...s,toM:Math.min(s.toM,total)}:s).filter(s=>Number.isFinite(s.fromM)&&Number.isFinite(s.toM)&&s.fromM>=0&&s.toM<=total&&s.toM>s.fromM).map(s=>{
    const level=Object.hasOwn(TRAFFIC_COLORS,s.level)?s.level:'unknown';
    return {...s,level,color:TRAFFIC_COLORS[level]};
  });
}
export function trafficGeometry(route, part, fromM=part.fromM) {
  const start=Math.max(part.fromM,fromM);
  if(start>=part.toM)return [];
  let lo=0,hi=route.cum.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(route.cum[mid]<=start)lo=mid+1;else hi=mid;}
  const points=[pointAt(route,start)];
  for(let i=lo;i<route.cum.length&&route.cum[i]<part.toM;i++) points.push(route.coords[i]);
  points.push(pointAt(route,part.toM));return points;
}
// Presentation only: route-confirmed signs use their ordered distance along
// the active polyline. Keep off-route/unknown signs at their mapped location.
export function roadSignMarkerPoint(sign, route) {
  const valid = p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) &&
    Math.abs(p[0]) <= 90 && Number.isFinite(p[1]) && Math.abs(p[1]) <= 180;
  const raw = [sign?.lat, sign?.lon];
  if (!valid(raw)) return null;
  const d = sign?.atM;
  if (sign.source !== 'route' || sign.direction !== 'matches' ||
      !Number.isFinite(d) || !Array.isArray(route?.coords) || !Array.isArray(route?.cum) ||
      route.coords.length < 2 || route.coords.length !== route.cum.length ||
      d < 0 || !Number.isFinite(route.cum.at(-1)) || d > route.cum.at(-1)) return raw;
  try {
    const p = pointAt(route, d);
    return valid(p) && hav(raw, p) <= 25 ? p : raw;
  } catch { return raw; }
}

export function createMapView(el,initialTheme='day') {
  const container = typeof el === 'string' ? document.getElementById(el) : el;
  const map = L.map(container, {zoomControl: false}).setView([39.5, -98.35], 4);
  // base map: Roadlog's vector style when the phone supports it, else the classic OSM tiles (toned down in CSS)
  // Keep a usable raster map visible while fetching and initializing WebGL.
  // iOS can report WebGL support but lose the context during initialization
  // or while navigating; don't leave a dead vector canvas over the map.
  const raster = L.tileLayer(SERVICES.tiles, {maxZoom: 19, attribution: ATTR});
  const showRaster = () => {
    container.classList.add('raster');
    if (!map.hasLayer(raster)) raster.addTo(map);
  };
  showRaster();
  let base = 'raster', theme=initialTheme, dayStyle=null, vectorMap=null, vectorControl=null;
  const applyTheme=()=>{if(vectorMap&&dayStyle){try{applyVectorTheme(vectorMap,dayStyle,theme);}catch{vectorControl?.fail();}}};
  if (window.L?.maplibreGL && window.maplibregl && hasWebGL()) {
    vectorControl=startVectorBasemap({
      loadStyle: async()=>{dayStyle=await roadlogStyle();return structuredClone(dayStyle);},
      mount: style => L.maplibreGL({style, attribution: VECTOR_ATTR, interactive: false}).addTo(map),
      remove: gl => { if (map.hasLayer(gl)) map.removeLayer(gl); },
      onReady: gl => { vectorMap=gl; applyTheme(); if(!vectorMap)return; base = 'vector'; container.classList.remove('raster'); map.removeLayer(raster); },
      onFallback: () => { vectorMap=null; base = 'raster'; showRaster(); },
    });
  }
  let resultsLayer = null, resultMarkers = [], altLines = [], roadLayer = null, stopsLayer = null;
  let trafficLayers=[], trafficEnabled=false, trafficSource=null;
  const clearTraffic=()=>{for(const x of trafficLayers)map.removeLayer(x.line);trafficLayers=[];};
  const drawTraffic=(route,enabled=true,alongM)=>{clearTraffic();trafficEnabled=enabled;trafficSource=trafficSnapshot(route,alongM);if(!enabled)return;
    trafficLayers=trafficParts(route,alongM).filter(part=>!Number.isFinite(alongM)||part.toM>alongM).map(part=>({part,line:L.polyline(trafficGeometry(route,part,Number.isFinite(alongM)?alongM:part.fromM),{color:part.color,weight:6.5,opacity:1,interactive:false,lineJoin:'round'}).addTo(map)}));};
  let me = null, acc = null, dest = null, routeCase = null, routeLine = null, doneLine = null, previewRoute = null, heading = 0, navMode = false;

  const dotIcon = L.divIcon({className: '', html: '<div class="dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10]});
  const carIcon = () => L.divIcon({className: '', html: `<div class="car" style="transform:rotate(${heading}deg)">${carSvg}</div>`, iconSize: [34, 34], iconAnchor: [17, 17]});
  const pinIcon = L.divIcon({className: '', html: '<div class="pinm"></div>', iconSize: [28, 28], iconAnchor: [14, 28]});
  const resIcon = (i, on) => L.divIcon({className: '', html: `<div class="resm${on ? ' on' : ''}">${i + 1}</div>`, iconSize: on ? [34, 34] : [26, 26], iconAnchor: on ? [17, 17] : [13, 13]});

  let reportLayer = null, testersLayer = null;
  // Map symbol filters (3A): the user can hide mapped signs or reports; layers still update while hidden.
  const shown = {signs: true, reports: true};
  const place = (layer, key) => { if (!layer) return; if (shown[key]) layer.addTo(map); else map.removeLayer(layer); };
  return {
    map,
    setTheme(next) { if(next===theme)return; theme=next; applyTheme(); },
    setMe(ll, accuracy, hdg) {
      if (hdg != null) heading = hdg;
      const icon = navMode ? carIcon() : dotIcon;
      if (!me) me = L.marker(ll, {icon, zIndexOffset: 1000, keyboard: false, interactive: false}).addTo(map);
      else { me.setLatLng(ll); if (navMode) me.setIcon(icon); }
      if (!navMode && accuracy) { if (!acc) acc = L.circle(ll, {radius: accuracy, color: '#1f7cf2', weight: 1, fillOpacity: .07, interactive: false}).addTo(map); else acc.setLatLng(ll).setRadius(accuracy); }
    },
    // Frame updates only move the existing navigation marker (no icon rebuild or pan).
    moveMe(ll) { if (navMode && me) me.setLatLng(ll); },
    // Testers map: other testers as labelled dots (name, and how long ago when not live).
    setTesters(list) {
      if (!testersLayer) testersLayer = L.layerGroup().addTo(map);
      testersLayer.clearLayers();
      for (const r of list || []) {
        const esc = x => String(x).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
        const arrow = Number.isFinite(r.heading) ? `<i style="transform:rotate(${r.heading}deg)"></i>` : '';
        L.marker([r.lat, r.lon], {keyboard: false, interactive: false, zIndexOffset: 400,
          icon: L.divIcon({className: 'tester', html: `<div class="tester-dot${r.demo ? ' demo' : ''}">${arrow}</div><span>${esc(r.name)}${r.label ? ' · ' + esc(r.label) : ''}</span>`, iconSize: [16, 16], iconAnchor: [8, 8]})}).addTo(testersLayer);
      }
    },
    setLayerVisible(key, on) { if (!(key in shown)) return; shown[key] = !!on; place(key === 'signs' ? roadLayer : reportLayer, key); },
    layerVisible: key => shown[key],
    // Hazard/police reports (Phase 3D): tap a marker to open its Still there / Not there card.
    setReports(list, onTap) {
      if (reportLayer) map.removeLayer(reportLayer);
      reportLayer = null;
      if (!list?.length) return;
      reportLayer = L.layerGroup(); place(reportLayer, 'reports');
      for (const r of list) {
        const m = L.marker([r.lat, r.lon], {zIndexOffset: 300, title: r.title, icon: L.divIcon({className: 'report-pin', html: `<span>${r.icon}</span>`, iconSize: [34, 34], iconAnchor: [17, 17]})}).addTo(reportLayer);
        m.on('click', () => onTap?.(r.id));
      }
    },
    setRoadSigns(signs, route = null) {
      if (roadLayer) map.removeLayer(roadLayer);
      roadLayer=null;
      if (!signs?.length) return;
      roadLayer=L.layerGroup(); place(roadLayer,'signs');
      for (const sign of signs) {
        const visual=signVisual(sign?.type);
        const point=roadSignMarkerPoint(sign,route);
        if(!visual || !point) continue;
        L.marker(point,{interactive:false,keyboard:false,zIndexOffset:250,title:'Mapped '+visual.label.toLowerCase()+(sign.type==='level_crossing'&&sign.gates===true?' · mapped gates':'')+' (not live)',icon:L.divIcon({className:'road-symbol',html:visual.html,iconSize:[30,34],iconAnchor:[15,17]})}).addTo(roadLayer);
      }
    },
    clearMe() { if (me) map.removeLayer(me); if (acc) map.removeLayer(acc); me = acc = null; },
    setNavMode(on) { navMode = on; map.options.zoomSnap = on ? 0 : 1; if (acc && on) { map.removeLayer(acc); acc = null; } if (me) me.setIcon(on ? carIcon() : dotIcon); },
    setDest(d) { if (dest) map.removeLayer(dest); dest = d ? L.marker([d.lat, d.lon], {icon: pinIcon, keyboard: false, interactive: false}).addTo(map) : null; },
    setStops(stops) {
      if(stopsLayer)map.removeLayer(stopsLayer);
      stopsLayer=L.layerGroup().addTo(map);
      stops.forEach((p,i)=>L.marker(p,{interactive:false,keyboard:false,title:'Stop '+(i+1),icon:L.divIcon({className:'',html:`<div class="resm stop-marker">${i+1}</div>`,iconSize:[26,26],iconAnchor:[13,13]})}).addTo(stopsLayer));
    },
    // several routes: alternatives grey and tappable, the chosen one in teal on top
    drawRoutes(routes, sel, onPick) {
      clearTraffic();
      for (const l of [routeCase, routeLine, doneLine, ...altLines]) if (l) map.removeLayer(l);
      routeCase = routeLine = doneLine = null; altLines = [];
      routes.forEach((r, i) => {
        if (i === sel) return;
        const c = L.polyline(r.geometry, {color: '#8d9fb9', weight: 9, opacity: .9, lineJoin: 'round'}).addTo(map);
        const l = L.polyline(r.geometry, {color: '#d3dce8', weight: 5.5, opacity: 1, lineJoin: 'round'}).addTo(map);
        for (const x of [c, l]) x.on('click', () => onPick(i));
        altLines.push(c, l);
      });
      const r = routes[sel];
      previewRoute = r;
      routeCase = L.polyline(r.geometry, {color: '#0b1f4d', weight: 11, opacity: .95, lineJoin: 'round'}).addTo(map);
      routeLine = L.polyline(r.geometry, {color: r.trafficAware?'#8a97a7':'#2f6fed', weight: 6.5, opacity: 1, lineJoin: 'round'}).addTo(map);
      drawTraffic(r);
    },
    // Starting the selected preview does not require rebuilding its two full polylines.
    // A different route (or a previously driven route) still needs the normal redraw.
    beginDrive(route, traffic) {
      if (previewRoute !== route || !routeCase || !routeLine) {
        this.drawRoute(route,traffic);
        return;
      }
      previewRoute = null;
      for (const l of altLines) map.removeLayer(l);
      altLines = [];
      this.setTrafficPresentation(route,traffic);
    },
    drawRoute(route, traffic=true) {
      previewRoute = null;
      clearTraffic();
      for (const l of altLines) map.removeLayer(l); altLines = [];
      for (const l of [routeCase, routeLine, doneLine]) if (l) map.removeLayer(l);
      routeCase = routeLine = doneLine = null;
      if (!route) return;
      routeCase = L.polyline(route.coords, {color: '#0b1f4d', weight: 11, opacity: .95, lineJoin: 'round'}).addTo(map);
      routeLine = L.polyline(route.coords, {color: traffic&&route.trafficAware?'#8a97a7':'#2f6fed', weight: 6.5, opacity: 1, lineJoin: 'round'}).addTo(map);
      drawTraffic(route,traffic);
    },
    refreshTraffic(route,alongM) { if(trafficEnabled)drawTraffic(route,true,alongM); },
    setTrafficPresentation(route,enabled,alongM) {
      const show=!!(enabled&&route?.trafficAware);
      if(show!==trafficEnabled) {
        drawTraffic(route,show,alongM);
        routeLine?.setStyle({color:show?'#8a97a7':'#2f6fed'});
      }
    },
    // grey out the part already driven
    setProgress(route, i, p, alongM) {
      if (!route) return;
      const done = route.coords.slice(0, i + 1).concat([p]);
      const left = [p].concat(route.coords.slice(i + 1));
      routeCase.setLatLngs(left); routeLine.setLatLngs(left);
      if(trafficEnabled&&trafficSnapshot(route,alongM)!==trafficSource)drawTraffic(route,true,alongM);
      if(Number.isFinite(alongM)) for(const x of trafficLayers){if(x.part.toM<=alongM){if(map.hasLayer(x.line))map.removeLayer(x.line);}else if(x.part.fromM<=alongM)x.line.setLatLngs(trafficGeometry(route,x.part,alongM));}
      if (!doneLine) doneLine = L.polyline(done, {color: '#a4b3c8', weight: 6, opacity: .8}).addTo(map); else doneLine.setLatLngs(done);
    },
    get base() { return base; },
    // search results as numbered pins; onPick(i) when one is tapped
    showResults(items, onPick) {
      if (resultsLayer) map.removeLayer(resultsLayer);
      resultMarkers = [];
      if (!items?.length) { resultsLayer = null; return; }
      resultsLayer = L.layerGroup().addTo(map);
      items.forEach((r, i) => {
        const m = L.marker([r.lat, r.lon], {icon: resIcon(i, false), keyboard: false, title: r.name, riseOnHover: true}).addTo(resultsLayer);
        m.on('click', () => onPick(i));
        resultMarkers.push(m);
      });
    },
    highlight(i) { resultMarkers.forEach((m, k) => { m.setIcon(resIcon(k, k === i)); m.setZIndexOffset(k === i ? 900 : 0); }); },
    clearResults() { if (resultsLayer) map.removeLayer(resultsLayer); resultsLayer = null; resultMarkers = []; },
    fitResults(items, topPad, bottomPad) {
      if (!items?.length) return;
      map.fitBounds(L.latLngBounds(items.map(r => [r.lat, r.lon])), {paddingTopLeft: [30, topPad], paddingBottomRight: [30, bottomPad], maxZoom: 16});
    },
    fit(bottomPad) { if (routeCase) map.fitBounds(routeCase.getBounds(), {paddingTopLeft: [30, 90], paddingBottomRight: [30, bottomPad + 30]}); },
  };
}

// small static map of a finished trip
export function miniMap(el, path, fallback) {
  const line = path && path.length > 1 ? path : fallback;
  if (!line || line.length < 2) { el.classList.add('hide'); return null; }
  const m = L.map(el, {zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false});
  L.tileLayer(SERVICES.tiles, {maxZoom: 19, attribution: ATTR}).addTo(m);
  L.polyline(line, {color: '#0b1f4d', weight: 7}).addTo(m);
  const pl = L.polyline(line, {color: '#2f6fed', weight: 4}).addTo(m);
  L.marker(line[0], {icon: L.divIcon({className: '', html: '<div class="startm"></div>', iconSize: [14, 14], iconAnchor: [7, 7]})}).addTo(m);
  L.marker(line[line.length - 1], {icon: L.divIcon({className: '', html: '<div class="pinm"></div>', iconSize: [28, 28], iconAnchor: [14, 28]})}).addTo(m);
  m.fitBounds(pl.getBounds(), {padding: [24, 24]});
  return m;
}
