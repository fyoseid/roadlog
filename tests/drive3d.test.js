import test from 'node:test';
import assert from 'node:assert/strict';
import {glZoom, lookAhead, lngLat, lineFeature, frame, introFrame} from '../js/drive3d.js';
import {normalizeView, readView, saveView, VIEW_KEY} from '../js/ui.js';
import {createDriveCamera} from '../js/mapview.js';

test('3D view converts Leaflet zoom and [lat, lon] for MapLibre', () => {
  assert.equal(glZoom(17), 16);
  assert.deepEqual(lngLat([39, -94]), [-94, 39]);
  assert.deepEqual(lineFeature([[39, -94], [39.1, -94.2]]).geometry.coordinates, [[-94, 39], [-94.2, 39.1]]);
  assert.deepEqual(lineFeature(null).geometry.coordinates, []);
});

test('3D frame is heading-up, tilted, and keeps the car low on screen', () => {
  const f = frame([39, -94], {zoom: 16, bearing: 90, pitch: 50}, 800);
  assert.deepEqual(f.center, [-94, 39]);
  assert.equal(f.zoom, 15); assert.equal(f.bearing, 90); assert.equal(f.pitch, 50);
  assert.equal(f.padding.top, 304); assert.equal(lookAhead(-5).top, 0);
  const i = introFrame([39, -94], {zoom: 16, bearing: 0, pitch: 45}, 800);
  assert.ok(i.duration >= 1000 && i.essential);
});

test('driving view setting defaults to 2D and saves 3D', () => {
  const m = new Map(), store = {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v)};
  assert.equal(readView(store), '2d');
  assert.equal(saveView('3d', store), '3d'); assert.equal(m.get(VIEW_KEY), '3d'); assert.equal(readView(store), '3d');
  assert.equal(normalizeView('bogus'), '2d');
  assert.equal(readView({getItem() { throw new Error('blocked'); }}), '2d');
});

test('drive camera exposes bearing and tilt for the 3D map', () => {
  const c = createDriveCamera();
  assert.equal(c.view.zoom, c.zoom); assert.ok(c.view.pitch > 0);
  const st = {gps: 'ok', fixAccepted: true, routeState: 'on_route', step: {type: 'continue'}, toManeuverM: 2000};
  c.update(st, {speed: 20, heading: 135}, {}, null, 1000);
  assert.equal(c.view.bearing, 135); assert.equal(c.view.zoom, c.zoom);
});

import {trafficFeatures, signMarkers, reportMarkers, createDrive3D} from '../js/drive3d.js';
const overlayRoute = {
  coords: [[39, -94], [39.001, -94], [39.002, -94]], cum: [0, 100, 200], trafficAware: true,
  traffic: [{fromM: 0, toM: 100, level: 'heavy'}, {fromM: 100, toM: 200, level: 'unrecognized'}]
};

test('3D traffic uses mapped run colors, clips progress, and clears on no fresh data', () => {
  const first = trafficFeatures(overlayRoute, true, 50).features;
  assert.equal(first.length, 2);
  assert.equal(first[0].properties.level, 'heavy');
  assert.deepEqual(first[0].geometry.coordinates[0], [-94, 39.0005]);
  assert.equal(first[1].properties.level, 'unknown');
  assert.equal(trafficFeatures(overlayRoute, true, 100).features.length, 1);
  assert.deepEqual(trafficFeatures(overlayRoute, false, 0).features, []);
  assert.deepEqual(trafficFeatures({...overlayRoute, trafficAware:false}, true, 0).features, []);
  const newer = {...overlayRoute, liveTraffic:{alongM:100, traffic:[{fromM:100,toM:200,level:'low'}]}};
  assert.equal(trafficFeatures(newer,true,120).features[0].properties.level,'low');
});

test('3D signs use shared mapped positioning and static icons, reports validate coordinates', () => {
  const signs = [{type:'traffic_signals',lat:39.001,lon:-94,source:'route',direction:'matches',atM:100},
    {type:'stop',lat:39.5,lon:-94,source:'route',direction:'matches',atM:100},
    {type:'nonsense',lat:39,lon:-94},{type:'stop',lat:91,lon:-94}];
  const m = signMarkers(signs,overlayRoute);
  assert.deepEqual(m.map(x=>x.point),[[39.001,-94],[39.5,-94]]);
  assert.match(m[0].title,/not live/);
  assert.equal((m[0].html.match(/<i>/g)||[]).length,3);
  const reports = reportMarkers([{id:'a',lat:39,lon:-94,icon:'!',title:'Unverified'},{lat:0,lon:181}]);
  assert.deepEqual(reports,[{id:'a',point:[39,-94],icon:'!',title:'Unverified'}]);
});

test('3D overlay lifecycle shows latest pending data, honors filters and clears on hide/reroute', async () => {
  const old = {document:globalThis.document, window:globalThis.window, fetch:globalThis.fetch};
  let map, fail, tapped, markers = [];
  const element = () => ({setAttribute(){},append(){},addEventListener(type,fn){this[type]=fn;},getContext(){return {};}});
  const classes = new Set(['hide']);
  const container={classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k)}};
  class GL {
    constructor(){map=this;this.sources=new Map();this.layers=new Map();this.events={};}
    on(k,fn){this.events[k]=fn;} once(k,fn){this.events[k]=fn;} resize(){}
    addSource(k,{data}){this.sources.set(k,{data,setData(x){this.data=x;}});}
    getSource(k){return this.sources.get(k);}
    addLayer(l){this.layers.set(l.id,l);}
    getLayer(k){return this.layers.get(k);}
    setPaintProperty(k,p,v){this.layers.get(k).paint[p]=v;}
    remove(){}
  }
  class Marker {
    constructor({element}){this.el=element;}
    setLngLat(p){this.point=p;return this;} addTo(){markers.push(this);return this;}
    remove(){markers=markers.filter(m=>m!==this);}
  }
  globalThis.document={createElement:element};
  globalThis.window={maplibregl:{Map:GL,Marker}};
  globalThis.fetch=async()=>({ok:true,json:async()=>({layers:[]})});
  try {
    const d=createDrive3D(container,{onFail:e=>{fail=e;}});
    const sign={type:'stop',lat:39,lon:-94};
    const report={id:'a',lat:39,lon:-94,icon:'!',title:'unverified'};
    d.setReports([report],id=>tapped=id);
    const starting=d.show(overlayRoute);
    d.setTrafficPresentation(overlayRoute,true,100);
    d.setRoadSigns([sign],overlayRoute);
    d.setLayerVisible('signs',false);
    assert.equal(await starting,true);
    map.events.load();
    assert.equal(map.getSource('rl-traffic').data.features.length,1);
    assert.equal(markers.length,1);
    markers[0].el.click();assert.equal(tapped,'a');
    d.setLayerVisible('signs',true); assert.equal(markers.length,2);
    d.setLayerVisible('reports',false); assert.equal(markers.length,1);
    d.setTrafficPresentation(overlayRoute,false,100);
    assert.equal(map.getSource('rl-traffic').data.features.length,0);
    assert.equal(map.getLayer('rl-route').paint['line-color'],'#2f6fed');
    await d.show(overlayRoute);assert.equal(markers.length,0);
    d.setLayerVisible('reports',true);assert.equal(markers.length,1);
    d.hide();assert.equal(markers.length,0);
    assert.equal(d.active,false);assert.equal(fail,undefined);
  } finally { Object.assign(globalThis,old); }
});
