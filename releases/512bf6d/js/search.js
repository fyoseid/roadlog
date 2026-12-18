// Nearby-first search. Three kinds of question:
//  - category ("gas", "coffee shops")      -> OpenStreetMap places with that tag around you (Overpass)
//  - business or name ("Casey's", "Target") -> places with that name/brand around you (Overpass) + Photon
//  - address, street, city, ZIP, landmark  -> Photon, biased to where you are
// Every result gets a real distance from the search center, and the list is ordered by it.
import {SERVICES} from './config.js';
import {hav} from './geo.js';
import {parseHours, hoursStatus} from './hours.js';
import {corridorQuery} from './nav/along.js';

// The search surface has one owner at a time (typed debounce, live results,
// or full list). A menu close or direct selection invalidates both queued
// callbacks and in-flight requests, even if a provider ignores abort.
export function createSearchLifecycle({schedule=(fn,ms)=>setTimeout(fn,ms),
  unschedule=id=>clearTimeout(id)}={}) {
  let generation=0, pending=null, current=null;
  const isCurrent=ctl=>!!ctl&&current===ctl&&!ctl.signal.aborted;
  function cancel() {
    generation++;
    if(pending!==null)unschedule(pending);
    pending=null;
    const old=current;current=null;old?.abort();
  }
  function begin() {cancel();current=new AbortController();return current;}
  function defer(fn,ms) {
    cancel();
    const token=generation;
    pending=schedule(()=>{
      if(token!==generation||pending===null)return;
      pending=null;fn();
    },ms);
  }
  // Business-name lookup has a second debounce. Abort must clear this
  // timer and resolve its waiter so old work doesn't linger.
  function wait(ctl,ms) {
    if(!isCurrent(ctl))return Promise.resolve(false);
    return new Promise(resolve=>{
      let timer,done=false;
      const finish=()=>{
        if(done)return;done=true;
        ctl.signal.removeEventListener('abort',finish);
        unschedule(timer);
        resolve(isCurrent(ctl));
      };
      timer=schedule(finish,ms);
      ctl.signal.addEventListener('abort',finish,{once:true});
    });
  }
  return {cancel,begin,defer,wait,isCurrent};
}

// ---- categories: words people type -> OpenStreetMap tags ----
export const CATEGORIES = [
  {id: 'fuel', nominatim: 'gas station', label: 'Gas stations', chip: 'Gas', words: ['gas', 'gas station', 'gas stations', 'fuel', 'petrol', 'gasoline'], tags: [['amenity', 'fuel']]},
  {id: 'coffee', nominatim: 'cafe', label: 'Coffee shops', chip: 'Coffee', words: ['coffee', 'coffee shop', 'coffee shops', 'cafe', 'cafes', 'café', 'cafés'], tags: [['amenity', 'cafe']]},
  {id: 'restaurant', nominatim: 'restaurant', label: 'Restaurants', chip: 'Restaurants', words: ['restaurant', 'restaurants', 'food', 'dinner', 'lunch', 'places to eat', 'eat'], tags: [['amenity', 'restaurant']]},
  {id: 'fastfood', nominatim: 'fast food', label: 'Fast food', chip: 'Fast food', words: ['fast food', 'fastfood', 'drive thru', 'drive-thru', 'burgers'], tags: [['amenity', 'fast_food']]},
  {id: 'grocery', nominatim: 'supermarket', label: 'Grocery stores', chip: 'Groceries', words: ['grocery', 'groceries', 'grocery store', 'grocery stores', 'supermarket', 'supermarkets'], tags: [['shop', 'supermarket|grocery|greengrocer']]},
  {id: 'parking', nominatim: 'parking', label: 'Parking', chip: 'Parking', words: ['parking', 'parking lot', 'parking lots', 'parking garage', 'garage'], tags: [['amenity', 'parking']]},
  {id: 'hotel', nominatim: 'hotel', label: 'Hotels', chip: 'Hotels', words: ['hotel', 'hotels', 'motel', 'motels', 'lodging', 'inn'], tags: [['tourism', 'hotel|motel']]},
  {id: 'pharmacy', nominatim: 'pharmacy', label: 'Pharmacies', chip: 'Pharmacy', words: ['pharmacy', 'pharmacies', 'drugstore', 'drug store', 'chemist'], tags: [['amenity', 'pharmacy'], ['shop', 'chemist']]},
  {id: 'ev', nominatim: 'charging station', label: 'EV charging', chip: 'EV charging', words: ['ev charging', 'charging', 'charging station', 'charging stations', 'ev charger', 'ev chargers', 'supercharger'], tags: [['amenity', 'charging_station']]},
  {id: 'carwash', nominatim: 'car wash', label: 'Car washes', chip: 'Car wash', words: ['car wash', 'car washes', 'carwash'], tags: [['amenity', 'car_wash']]},
  {id: 'bank', nominatim: 'bank', label: 'Banks', chip: 'Banks', words: ['bank', 'banks'], tags: [['amenity', 'bank']]},
  {id: 'atm', nominatim: 'atm', label: 'ATMs', chip: 'ATM', words: ['atm', 'atms', 'cash machine'], tags: [['amenity', 'atm']]},
  {id: 'hospital', nominatim: 'hospital', label: 'Hospitals', chip: 'Hospitals', words: ['hospital', 'hospitals', 'emergency room', 'er'], tags: [['amenity', 'hospital']]},
  {id: 'mall', nominatim: 'mall', label: 'Shopping centers', chip: 'Shopping', words: ['mall', 'malls', 'shopping mall', 'shopping malls', 'shopping center', 'shopping centers', 'shopping centre', 'shopping'], tags: [['shop', 'mall|department_store']]},
  {id: 'convenience', nominatim: 'convenience store', label: 'Convenience stores', chip: 'Convenience', words: ['convenience store', 'convenience stores', 'convenience'], tags: [['shop', 'convenience']]},
  {id: 'hardware', nominatim: 'hardware store', label: 'Hardware stores', chip: 'Hardware', words: ['hardware', 'hardware store', 'hardware stores', 'home improvement'], tags: [['shop', 'hardware|doityourself']]},
  {id: 'bar', nominatim: 'bar', label: 'Bars', chip: 'Bars', words: ['bar', 'bars', 'pub', 'pubs'], tags: [['amenity', 'bar|pub']]},
  {id: 'rest', nominatim: 'rest area', label: 'Rest areas', chip: 'Rest areas', words: ['rest area', 'rest areas', 'rest stop', 'rest stops'], tags: [['highway', 'rest_area|services']]},
];

const LABELS = {fuel: 'Gas station', cafe: 'Coffee shop', restaurant: 'Restaurant', fast_food: 'Fast food', supermarket: 'Grocery store', grocery: 'Grocery store',
  greengrocer: 'Grocery store', parking: 'Parking', hotel: 'Hotel', motel: 'Motel', pharmacy: 'Pharmacy', chemist: 'Pharmacy', charging_station: 'EV charging',
  car_wash: 'Car wash', bank: 'Bank', atm: 'ATM', hospital: 'Hospital', mall: 'Shopping center', department_store: 'Department store', convenience: 'Convenience store',
  hardware: 'Hardware store', doityourself: 'Home improvement', bar: 'Bar', pub: 'Pub', rest_area: 'Rest area', services: 'Service area', clinic: 'Clinic',
  house: 'Address', street: 'Street', city: 'City', town: 'Town', village: 'Village', hamlet: 'Place', suburb: 'Neighborhood', neighbourhood: 'Neighborhood',
  state: 'State', county: 'County', postcode: 'ZIP code', country: 'Country', school: 'School', university: 'University', park: 'Park', stadium: 'Stadium',
  airport: 'Airport', aerodrome: 'Airport', place_of_worship: 'Place of worship', library: 'Library', museum: 'Museum', attraction: 'Attraction',
  townhall: 'Town hall', police: 'Police', fire_station: 'Fire station', post_office: 'Post office', cinema: 'Cinema', theatre: 'Theater', dentist: 'Dentist',
  doctors: 'Doctor', veterinary: 'Vet', car_repair: 'Car repair', car: 'Car dealer', tyres: 'Tires', clothes: 'Clothing store', electronics: 'Electronics store',
  variety_store: 'Variety store', general: 'General store', ice_cream: 'Ice cream', bakery: 'Bakery', alcohol: 'Liquor store', pet: 'Pet store'};
const human = v => LABELS[v] || (v ? (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, ' ') : '');
const PLACE_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'state', 'county', 'country', 'postcode', 'suburb', 'neighbourhood', 'district', 'locality']);

export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’`.]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

// ---- what kind of search is this? ----
export function intentOf(q) {
  const n = norm(q).replace(/\b(near me|nearby|near by|closest|nearest|around me|close by|close to me)\b/g, '').replace(/\s+/g, ' ').trim();
  const cat = CATEGORIES.find(c => c.words.some(w => norm(w) === n));
  if (cat) return {kind: 'category', cat, text: n};
  const address = /^\d+\s+\S/.test(n) || /\b\d{5}(-\d{4})?\b/.test(q) || /,/.test(q);
  return {kind: address ? 'address' : 'text', text: n};
}

// categories whose words start with what was typed (for suggestions)
export function suggestCategories(q) {
  const n = norm(q); if (n.length < 2) return [];
  return CATEGORIES.filter(c => c.words.some(w => norm(w).startsWith(n)) || norm(c.label).startsWith(n)).slice(0, 3);
}

// ---- HTTP with timeout, abort and fallback hosts ----
// one quiet retry: public servers drop the odd request
async function getJson(url, opts = {}) {
  try { return await getJsonOnce(url, opts); }
  catch (e) { if (opts.signal?.aborted || opts.method === 'POST') throw e; await new Promise(r => setTimeout(r, 600)); return getJsonOnce(url, opts); }
}
async function getJsonOnce(url, {signal, method = 'GET', body, timeout = SERVICES.timeoutMs} = {}) {
  const ctl = new AbortController();
  if (signal?.aborted) ctl.abort();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, {method, body, signal: ctl.signal, headers: body ? {'Content-Type': 'application/x-www-form-urlencoded'} : undefined});
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(t); signal?.removeEventListener('abort', onAbort); }
}
let overpassIdx = 0, overpassDownUntil = 0;
export async function overpass(query, signal) {
  if (Date.now() < overpassDownUntil) throw new Error('overpass down');   // don't wait on it again for a while
  const hosts = SERVICES.overpass;
  let err;
  for (let k = 0; k < hosts.length; k++) {
    const i = (overpassIdx + k) % hosts.length;
    try { const js = await getJson(hosts[i], {signal, method: 'POST', body: 'data=' + encodeURIComponent(query), timeout: 15000}); overpassIdx = i; return js; }
    catch (e) { if (signal?.aborted) throw e; err = e; }
  }
  overpassDownUntil = Date.now() + 3 * 60000;
  throw err;
}

// A house number without an actual street is not a resolved street address.
const streetAddress = (number,road) => typeof road==='string'&&road.trim() ? [String(number??'').trim(),road.trim()].filter(Boolean).join(' ') : '';
// ---- turning provider data into one result shape ----
function fromOsm(e, center) {
  const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (lat == null) return null;
  const kind = t.amenity || t.shop || t.tourism || t.leisure || t.highway || t.office || t.healthcare || '';
  const street = streetAddress(t['addr:housenumber'],t['addr:street']);
  const city = [t['addr:city'], t['addr:state']].filter(Boolean).join(', ');
  const name = t.name || t.brand || human(kind);
  return {
    id: 'osm:' + e.type + e.id, name, brand: t.brand || '', lat, lon,
    category: human(t.cuisine && /restaurant|fast_food/.test(kind) ? kind : kind) + (t.cuisine && /restaurant|fast_food|cafe/.test(kind) ? ' · ' + human(t.cuisine.split(';')[0]) : ''),
    address: [street, city, t['addr:postcode']].filter(Boolean).join(', '), hasStreet: !!street, hours: parseHours(t.opening_hours), hoursRaw: t.opening_hours || '',
    distM: hav([center[0], center[1]], [lat, lon]), source: 'osm', poi: true,
  };
}
function fromPhoton(f, center) {
  const p = f.properties || {}, [lon, lat] = f.geometry.coordinates;
  const street = streetAddress(p.housenumber,p.street || (p.osm_key === 'highway' ? p.name : ''));
  const locality = [p.city || p.town || p.village || p.district || p.county, p.state, p.postcode].filter(Boolean);
  const name = p.name || street || p.city || p.county || p.state || 'Unnamed place';
  const type = p.type || p.osm_value;
  const place = p.osm_key === 'boundary' || (p.osm_key === 'place' && PLACE_TYPES.has(p.osm_value)) || (!p.name && PLACE_TYPES.has(type));
  // a named shop/amenity is a business even when Photon's "type" says house
  const business = !place && p.name && !['place', 'highway', 'building', 'boundary', 'landuse'].includes(p.osm_key);
  return {
    id: `photon:${p.osm_type}${p.osm_id}`, name, lat, lon,
    category: business ? human(p.osm_value) : p.osm_key === 'highway' ? 'Street' : place ? human(p.osm_value || type) : human(type),
    hasStreet: !!street, address: [street, ...locality, p.countrycode && p.countrycode !== 'US' ? p.country : ''].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', '),
    distM: hav([center[0], center[1]], [lat, lon]), source: 'photon', place, poi: !!business,
  };
}

// ---- ranking ----
const matches = (r, n) => { const nn = norm(r.name) + ' ' + norm(r.brand) + ' ' + norm(r.address); return n.split(' ').every(w => nn.includes(w)); };
export function rank(items, n, kind = 'text') {
  // drop duplicates: same name within 150 m (keep the one with more detail)
  const out = [];
  for (const r of items) {
    const dup = out.findIndex(o => norm(o.name) === norm(r.name) && hav([o.lat, o.lon], [r.lat, r.lon]) < 150);
    if (dup < 0) out.push(r);
    else {
      const old = out[dup];
      const addr = r.hasStreet && !old.hasStreet || r.address && !old.address ? r : old;
      // A POI with opening hours must not overwrite a verified street address.
      out[dup] = {...old, hours: old.hours || r.hours, hoursRaw: old.hoursRaw || r.hoursRaw,
        address: addr.address, hasStreet: addr.hasStreet, poi: old.poi || r.poi};
    }
  }
  const exactPlace = out.filter(r => r.place && (norm(r.name) === n || n.startsWith(norm(r.name) + ' '))); // "Lawrence, Kansas" -> the city first
  const rest = out.filter(r => !exactPlace.includes(r));
  // for a business/name search, matching businesses come before streets that share the name
  const tier = r => kind === 'text' && !r.poi ? 1 : 0;
  const good = rest.filter(r => matches(r, n)).sort((a, b) => tier(a) - tier(b) || a.distM - b.distM);
  const other = rest.filter(r => !matches(r, n)).sort((a, b) => a.distM - b.distM);
  return [...exactPlace, ...good, ...other];
}

export function withStatus(r, now) { return {...r, status: hoursStatus(r.hours, now)}; }

// ---- providers ----
const RADII = {category: [3000, 8000, 20000, 50000], text: [10000, 30000, 80000]};
export const radiiFor = kind => RADII[kind === 'category' ? 'category' : 'text'];

function tagFilter([k, v]) { return v.includes('|') ? `["${k}"~"^(${v})$"]` : `["${k}"="${v}"]`; }
export function categoryQuery(cat, c, R) {
  return `[out:json][timeout:15];(${cat.tags.map(t => `nwr${tagFilter(t)}(around:${R},${c[0].toFixed(5)},${c[1].toFixed(5)});`).join('')});out center tags 120;`;
}
// a name regex that ignores apostrophes and case: "caseys" matches "Casey's"
export function nameRegex(n) {
  return '(^| )' + n.replace(/ /g, '').split('').map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("['’.]? ?");
}
export function nameQuery(n, c, R) {
  const re = nameRegex(n).replace(/"/g, '');
  const at = `(around:${R},${c[0].toFixed(5)},${c[1].toFixed(5)})`;
  return `[out:json][timeout:15];(nwr["name"~"${re}",i]${at};nwr["brand"~"${re}",i]${at};);out center tags 80;`;
}
const isPoi = t => t && (t.amenity || t.shop || t.tourism || t.leisure || t.office || t.healthcare || t.craft || t.brand);

export async function searchCategory(cat, center, R, signal, explicit = true) {
  try {
    const js = await overpass(categoryQuery(cat, center, R), signal);
    return js.elements.map(e => fromOsm(e, center)).filter(Boolean).sort((a, b) => a.distM - b.distM);
  } catch (e) {
    if (signal?.aborted || !cat.nominatim || !explicit) throw e;
    return searchCategoryNominatim(cat, center, R, signal); // backup when Overpass servers are down
  }
}
// OpenStreetMap's own search understands phrases like "gas station" inside a box.
// Its policy allows about one request a second, so it's only used for explicit category searches.
let nominatimQueue = Promise.resolve();
function nominatim(url, signal) {
  const next = nominatimQueue.then(async () => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try { return await getJsonOnce(url, {signal}); }
    finally { await new Promise(r => setTimeout(r,1100)); }
  });
  // Release the queue after a success OR failure, with the delay included.
  nominatimQueue = next.catch(()=>{});
  return next;
}
export async function searchAddressFallback(q, center, signal) {
  const data = await nominatim(`${SERVICES.geocoderFallback}?format=jsonv2&addressdetails=1&limit=10&q=${encodeURIComponent(q)}`,signal);
  return data.map(x => {
    const a=x.address || {}, lat=+x.lat, lon=+x.lon, street=streetAddress(a.house_number,a.road);
    return {id:`osm:${x.osm_type}${x.osm_id}`,name:x.name || street || x.display_name?.split(',')[0] || 'Address',lat,lon,address:x.display_name || [street,a.city||a.town,a.state,a.postcode].filter(Boolean).join(', '),hasStreet:!!street,category:'Address',distM:hav(center,[lat,lon]),source:'nominatim'};
  }).filter(x => Number.isFinite(x.lat)&&Number.isFinite(x.lon));
}
export async function searchCategoryNominatim(cat, center, R, signal) {
  const dLat = R / 111000, dLon = R / (111000 * Math.cos(center[0] * Math.PI / 180));
  const box = [center[1] - dLon, center[0] + dLat, center[1] + dLon, center[0] - dLat].map(v => v.toFixed(5)).join(',');
  const js = await nominatim(`${SERVICES.geocoderFallback}?format=jsonv2&limit=40&bounded=1&addressdetails=1&extratags=1&viewbox=${box}&q=${encodeURIComponent(cat.nominatim)}`, signal);
  return js.map(x => {
    const a = x.address || {}, lat = +x.lat, lon = +x.lon;
    return {id: `osm:${x.osm_type}${x.osm_id}`, name: x.name || human(x.type), lat, lon, category: human(x.type),
      hasStreet: !!a.road, address: [[a.house_number, a.road].filter(Boolean).join(' '), a.city || a.town || a.village || a.suburb, a.state].filter(Boolean).join(', '),
      hours: parseHours(x.extratags?.opening_hours), distM: hav(center, [lat, lon]), source: 'nominatim', poi: true};
  }).filter(r => hav(center, [r.lat, r.lon]) <= R * 1.05).sort((a, b) => a.distM - b.distM);
}
export async function searchNamesNearby(n, center, R, signal) {
  if (n.replace(/ /g, '').length < 3) return [];
  const js = await overpass(nameQuery(n, center, R), signal);
  return js.elements.filter(e => isPoi(e.tags)).map(e => fromOsm(e, center)).filter(Boolean);
}
export async function searchPhoton(q, center, {bboxKm, signal, limit = 12} = {}) {
  let url = `${SERVICES.geocoder}?q=${encodeURIComponent(q)}&limit=${limit}&lang=en&lat=${center[0].toFixed(4)}&lon=${center[1].toFixed(4)}`;
  if (bboxKm) {
    const dLat = bboxKm / 111, dLon = bboxKm / (111 * Math.cos(center[0] * Math.PI / 180));
    url += `&bbox=${(center[1] - dLon).toFixed(4)},${(center[0] - dLat).toFixed(4)},${(center[1] + dLon).toFixed(4)},${(center[0] + dLat).toFixed(4)}`;
  }
  const js = await getJson(url, {signal});
  return (js.features || []).map(f => fromPhoton(f, center));
}
export async function reverse(p, signal, explicit = false) {
  try {
    const js = await getJson(`${SERVICES.geocoder.replace('/api/', '/reverse')}?lat=${p.lat}&lon=${p.lon}&lang=en`, {signal});
    const pr = js.features?.[0]?.properties || {};
    const street=streetAddress(pr.housenumber,pr.street);
    if (street) return [street,pr.city||pr.town||pr.village||pr.district,pr.state,pr.postcode].filter(Boolean).join(', ');
    if (!explicit) return '';
  } catch(e) { if (signal?.aborted || !explicit) throw e; }
  const j=await nominatim(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${p.lat}&lon=${p.lon}`,signal);
  const a=j.address||{};
  return a.road ? [[a.house_number,a.road].filter(Boolean).join(' '),a.city||a.town||a.village||a.suburb,a.state,a.postcode].filter(Boolean).join(', ') : '';
}

// ---- along the route (Claude, build-order step 6) ----
// Places of one category around the road ahead. pts: corridor points (js/nav/along.js corridor()),
// R: metres either side. Overpass first (one query around the whole line); if its servers are down,
// OpenStreetMap's own search inside the corridor's bounding box. Filter and order the result with
// js/nav/along.js placesAlong(), which drops anything not close to the road ahead.
export async function searchCorridor(cat, pts, R, signal) {
  if (!pts?.length) return [];
  const from = pts[0];
  try {
    const js = await overpass(corridorQuery(cat, pts, R), signal);
    return js.elements.map(e => fromOsm(e, from)).filter(Boolean);
  } catch (e) {
    if (signal?.aborted || !cat.nominatim) throw e;
    let s = 90, w = 180, n = -90, ea = -180;
    for (const [la, lo] of pts) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); ea = Math.max(ea, lo); }
    const dLat = R / 111000, dLon = R / (111000 * Math.cos(from[0] * Math.PI / 180));
    const box = [w - dLon, n + dLat, ea + dLon, s - dLat].map(v => v.toFixed(5)).join(',');
    const js = await nominatim(`${SERVICES.geocoderFallback}?format=jsonv2&limit=50&bounded=1&addressdetails=1&extratags=1&viewbox=${box}&q=${encodeURIComponent(cat.nominatim)}`, signal);
    return js.map(x => {
      const a = x.address || {}, lat = +x.lat, lon = +x.lon;
      return {id: `osm:${x.osm_type}${x.osm_id}`, name: x.name || human(x.type), lat, lon, category: human(x.type),
        hasStreet: !!a.road, address: [[a.house_number, a.road].filter(Boolean).join(' '), a.city || a.town || a.village || a.suburb, a.state].filter(Boolean).join(', '),
        hours: parseHours(x.extratags?.opening_hours), distM: hav(from, [lat, lon]), source: 'nominatim', poi: true};
    }).filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
  }
}
