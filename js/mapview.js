// Everything Leaflet: the main map, markers, the route line and the small report map.
import {SERVICES} from './config.js';

const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://project-osrm.org">OSRM</a> · <a href="https://photon.komoot.io">Photon</a>';
const carSvg = '<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#0b3d3a" stroke="#fff" stroke-width="3"/><path d="M17 7l7 17-7-4-7 4z" fill="#fff"/></svg>';

export function createMapView(el) {
  const map = L.map(el, {zoomControl: false}).setView([39.5, -98.35], 4);
  L.tileLayer(SERVICES.tiles, {maxZoom: 19, attribution: ATTR}).addTo(map);
  let me = null, acc = null, dest = null, routeCase = null, routeLine = null, doneLine = null, heading = 0, navMode = false;

  const dotIcon = L.divIcon({className: '', html: '<div class="dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10]});
  const carIcon = () => L.divIcon({className: '', html: `<div class="car" style="transform:rotate(${heading}deg)">${carSvg}</div>`, iconSize: [34, 34], iconAnchor: [17, 17]});
  const pinIcon = L.divIcon({className: '', html: '<div class="pinm"></div>', iconSize: [28, 28], iconAnchor: [14, 28]});

  return {
    map,
    setMe(ll, accuracy, hdg) {
      if (hdg != null) heading = hdg;
      const icon = navMode ? carIcon() : dotIcon;
      if (!me) me = L.marker(ll, {icon, zIndexOffset: 1000, keyboard: false, interactive: false}).addTo(map);
      else { me.setLatLng(ll); if (navMode) me.setIcon(icon); }
      if (!navMode && accuracy) { if (!acc) acc = L.circle(ll, {radius: accuracy, color: '#1f7cf2', weight: 1, fillOpacity: .07, interactive: false}).addTo(map); else acc.setLatLng(ll).setRadius(accuracy); }
    },
    clearMe() { if (me) map.removeLayer(me); if (acc) map.removeLayer(acc); me = acc = null; },
    setNavMode(on) { navMode = on; if (acc && on) { map.removeLayer(acc); acc = null; } if (me) me.setIcon(on ? carIcon() : dotIcon); },
    setDest(d) { if (dest) map.removeLayer(dest); dest = d ? L.marker([d.lat, d.lon], {icon: pinIcon, keyboard: false, interactive: false}).addTo(map) : null; },
    drawRoute(route) {
      for (const l of [routeCase, routeLine, doneLine]) if (l) map.removeLayer(l);
      routeCase = routeLine = doneLine = null;
      if (!route) return;
      routeCase = L.polyline(route.coords, {color: '#0b3d3a', weight: 11, opacity: .95, lineJoin: 'round'}).addTo(map);
      routeLine = L.polyline(route.coords, {color: '#16a394', weight: 6.5, opacity: 1, lineJoin: 'round'}).addTo(map);
    },
    // grey out the part already driven
    setProgress(route, i, p) {
      if (!route) return;
      const done = route.coords.slice(0, i + 1).concat([p]);
      const left = [p].concat(route.coords.slice(i + 1));
      routeCase.setLatLngs(left); routeLine.setLatLngs(left);
      if (!doneLine) doneLine = L.polyline(done, {color: '#8e9a98', weight: 6, opacity: .8}).addTo(map); else doneLine.setLatLngs(done);
    },
    fit(bottomPad) { if (routeCase) map.fitBounds(routeCase.getBounds(), {paddingTopLeft: [30, 90], paddingBottomRight: [30, bottomPad + 30]}); },
  };
}

// small static map of a finished trip
export function miniMap(el, path, fallback) {
  const line = path && path.length > 1 ? path : fallback;
  if (!line || line.length < 2) { el.classList.add('hide'); return null; }
  const m = L.map(el, {zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false});
  L.tileLayer(SERVICES.tiles, {maxZoom: 19}).addTo(m);
  L.polyline(line, {color: '#0b3d3a', weight: 7}).addTo(m);
  const pl = L.polyline(line, {color: '#16a394', weight: 4}).addTo(m);
  L.marker(line[0], {icon: L.divIcon({className: '', html: '<div class="startm"></div>', iconSize: [14, 14], iconAnchor: [7, 7]})}).addTo(m);
  L.marker(line[line.length - 1], {icon: L.divIcon({className: '', html: '<div class="pinm"></div>', iconSize: [28, 28], iconAnchor: [14, 28]})}).addTo(m);
  m.fitBounds(pl.getBounds(), {padding: [24, 24]});
  return m;
}
