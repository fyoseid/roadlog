// Roadlog's own map look, built on OpenFreeMap's free "Positron" vector style (OpenStreetMap data).
// Soft neutral land, quiet parks and water, white streets, warm highways, few labels,
// so the teal route and the car stand out.
import {SERVICES} from './config.js';

const C = {
  land: '#eeede8', residential: '#eae8e2', park: '#d6e8cc', wood: '#dce9d3', water: '#aed1ea', waterway: '#9fc6e2',
  building: '#e7e5df', buildingLine: '#dcd9d2',
  minor: '#ffffff', minorCase: '#e1dfd9', major: '#ffffff', majorCase: '#d6d3cb',
  motorway: '#f8dc9b', motorwayCase: '#e2bb6a', rail: '#dedcd6',
  roadText: '#5f6866', placeText: '#283231', waterText: '#4b7ba3', halo: '#ffffff',
};

// paint overrides by layer id (ids from the Positron style; missing ones are skipped)
const PAINT = {
  background: {'background-color': C.land},
  park: {'fill-color': C.park},
  water: {'fill-color': C.water},
  waterway: {'line-color': C.waterway},
  landuse_residential: {'fill-color': C.residential},
  landcover_wood: {'fill-color': C.wood},
  building: {'fill-color': C.building, 'fill-outline-color': C.buildingLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, 0.8]},
  highway_path: {'line-color': '#e9e7e1'},
  highway_minor: {'line-color': C.minor, 'line-opacity': 1},
  highway_major_casing: {'line-color': C.majorCase},
  highway_major_inner: {'line-color': C.major},
  highway_major_subtle: {'line-color': '#e2dfd8'},
  highway_motorway_casing: {'line-color': C.motorwayCase},
  highway_motorway_inner: {'line-color': ['interpolate', ['linear'], ['zoom'], 5.8, '#efe2c2', 6, C.motorway]},
  highway_motorway_subtle: {'line-color': '#ecd9ad'},
  highway_motorway_bridge_casing: {'line-color': C.motorwayCase},
  highway_motorway_bridge_inner: {'line-color': C.motorway},
  tunnel_motorway_casing: {'line-color': '#e6d3a8'},
  tunnel_motorway_inner: {'line-color': '#f6ecd4'},
  railway: {'line-color': C.rail}, railway_transit: {'line-color': C.rail}, railway_service: {'line-color': C.rail},
  'highway-name-minor': {'text-color': C.roadText, 'text-halo-color': C.halo, 'text-halo-width': 1.2},
  'highway-name-major': {'text-color': C.roadText, 'text-halo-color': C.halo, 'text-halo-width': 1.2},
  'highway-name-path': {'text-color': '#8a9290'},
  water_name_point_label: {'text-color': C.waterText}, water_name_line_label: {'text-color': C.waterText},
  label_city: {'text-color': C.placeText}, label_town: {'text-color': C.placeText}, label_village: {'text-color': '#3d4746'},
  label_other: {'text-color': '#56605e'}, label_state: {'text-color': '#7a8482'},
};
// (kept for reference: a casing for minor streets looked hollow, so white roads on darker land are used instead)
const MINOR_CASE = {
  id: 'roadlog_minor_case', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom: 13,
  filter: ['all', ['==', '$type', 'LineString'], ['in', 'class', 'minor', 'service']],
  layout: {'line-cap': 'round', 'line-join': 'round'},
  paint: {'line-color': C.minorCase, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 13, 2.2, 18, 18]},
};
const HIDE = ['highway_path']; // footpaths add clutter while driving

export async function roadlogStyle() {
  const res = await fetch(SERVICES.mapStyle);
  if (!res.ok) throw new Error('style ' + res.status);
  const style = await res.json();
  for (const l of style.layers) {
    if (PAINT[l.id]) l.paint = {...(l.paint || {}), ...PAINT[l.id]};
    if (HIDE.includes(l.id)) l.layout = {...(l.layout || {}), visibility: 'none'};
    if (l.id === 'highway_minor') l.paint['line-width'] = ['interpolate', ['exponential', 1.5], ['zoom'], 13, 1.2, 18, 15];
  }
  const at = style.layers.findIndex(l => l.id === 'highway_minor');
  return style;
}

// Original low-glare palette. Shape, width, layer order and labels are unchanged.
export function nightPaint(layer) {
  const id=String(layer.id||'').toLowerCase();
  const land='#111317', water='#0c1824', park='#142019', line='#3a3f48', text='#b4bbc6', halo='#0d0f12';
  if(layer.type==='background')return {'background-color':land};
  if(layer.type==='fill')return {'fill-color':/water/.test(id)?water:/park|wood|grass|forest/.test(id)?park:/building/.test(id)?'#1e2228':/residential/.test(id)?'#15181c':land,
    ...(layer.paint?.['fill-outline-color']!=null?{'fill-outline-color':'#2a2f37'}:{})};
  if(layer.type==='line')return {'line-color':/water/.test(id)?'#1d3a50':/motorway/.test(id)?(/cas|tunnel/.test(id)?'#5e4b30':'#a88a55'):/rail/.test(id)?'#2c3139':/cas|boundary/.test(id)?'#23272e':line};
  if(layer.type==='symbol'&&layer.layout?.['text-field'])return {'text-color':/water/.test(id)?'#7d9db5':text,'text-halo-color':halo};
  return {};
}
// Restore original paint values exactly when returning to day; null resets defaults.
export function applyVectorTheme(gl, dayStyle, theme) {
  for(const layer of dayStyle.layers){
    if(!gl.getLayer(layer.id))continue;
    for(const [property,color] of Object.entries(nightPaint(layer))){
      gl.setPaintProperty(layer.id,property,theme==='night'?color:(layer.paint?.[property]??null));
    }
  }
}
