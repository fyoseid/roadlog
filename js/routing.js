// Search and routing against public OpenStreetMap services, plus spoken/written turn instructions.
import {SERVICES} from './config.js';
import {cumulative, compass} from './geo.js';

async function getJson(url, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), SERVICES.timeoutMs);
  try {
    const res = await fetch(url, {...opts, signal: ctl.signal});
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}

export async function route(from, to, tries = 2) {
  const url = `${SERVICES.router}${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&steps=true`;
  let js, err;
  for (let i = 0; i < tries; i++) {
    try { js = await getJson(url); break; } catch (e) { err = e; await new Promise(r => setTimeout(r, 800)); }
  }
  if (!js) throw Object.assign(new Error('unreachable'), {cause: err});
  if (js.code !== 'Ok' || !js.routes?.length) throw new Error(js.code === 'NoRoute' ? 'noroute' : 'bad');
  const r = js.routes[0];
  const coords = r.geometry.coordinates.map(c => [c[1], c[0]]);
  const cum = cumulative(coords);
  const out = {coords, cum, distance: r.distance, duration: r.duration, lastI: 0, steps: [], summary: r.legs.map(l => l.summary).filter(Boolean).join(', ')};
  let acc = 0;
  for (const s of r.legs.flatMap(l => l.steps)) {
    out.steps.push({type: s.maneuver.type, mod: s.maneuver.modifier, exit: s.maneuver.exit, bearing: s.maneuver.bearing_after,
      name: s.name, ref: s.ref, dest: s.destinations, exits: s.exits, at: acc, dist: s.distance, dur: s.duration, said: {}});
    acc += s.distance;
  }
  const k = acc ? cum[cum.length - 1] / acc : 1;
  for (const s of out.steps) s.at *= k;
  return out;
}

export async function search(q, near, explicit = false) {
  try {
    const bias = near ? `&lat=${near[0].toFixed(4)}&lon=${near[1].toFixed(4)}` : '';
    const js = await getJson(`${SERVICES.geocoder}?q=${encodeURIComponent(q)}&limit=7&lang=en${bias}`);
    return (js.features || []).map(f => {
      const p = f.properties || {}, [lon, lat] = f.geometry.coordinates;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const name = p.name || street || p.city || 'Unnamed place';
      const sub = [p.name ? street : '', p.city || p.district || p.county, p.state, p.country === 'United States' ? '' : p.country]
        .filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ');
      return {name, sub, lat, lon};
    });
  } catch (e) {
    // Photon down: one Nominatim request (its policy allows ~1/sec, no type-ahead), so only on explicit search
    if (!explicit) throw e;
    const js = await getJson(`${SERVICES.geocoderFallback}?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`);
    return js.map(p => ({name: p.name || p.display_name.split(',')[0], sub: p.display_name.split(',').slice(1, 4).join(',').trim(), lat: +p.lat, lon: +p.lon}));
  }
}

const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

export function stepText(s, destName) {
  if (!s) return '';
  const road = s.name && s.ref && !s.name.includes(s.ref) ? `${s.name} (${s.ref})` : (s.name || s.ref || '');
  const onto = road ? ' onto ' + road : '';
  const turn = {'uturn': 'Make a U-turn', 'sharp right': 'Turn sharp right', 'right': 'Turn right', 'slight right': 'Bear right', 'straight': 'Go straight',
    'slight left': 'Bear left', 'left': 'Turn left', 'sharp left': 'Turn sharp left'}[s.mod] || 'Continue';
  const side = /left/.test(s.mod || '') ? 'left' : /right/.test(s.mod || '') ? 'right' : '';
  switch (s.type) {
    case 'depart': return `Head ${compass(s.bearing || 0)}${road ? ' on ' + road : ''}`;
    case 'arrive': return 'Arrive at ' + (destName || 'your destination') + (side ? `, on the ${side}` : '');
    case 'new name': case 'continue': return (side || s.mod === 'uturn' ? turn : 'Continue') + (road ? (side ? ' onto ' : ' on ') + road : '');
    case 'merge': return 'Merge' + (side ? ' ' + side : '') + onto;
    case 'on ramp': return 'Take the ramp' + (side ? ' on the ' + side : '') + (road ? ' to ' + road : s.dest ? ' toward ' + s.dest : '');
    case 'off ramp': return 'Take exit' + (s.exits ? ' ' + s.exits.split(';')[0] : '') + (side ? ' on the ' + side : '') + (s.dest ? ' toward ' + s.dest : road ? ' to ' + road : '');
    case 'fork': return 'Keep ' + (side || 'straight') + ' at the fork' + onto;
    case 'roundabout': case 'rotary': return `At the roundabout, take the ${ord(s.exit || 1)} exit${onto}`;
    case 'exit roundabout': case 'exit rotary': return 'Exit the roundabout' + onto;
    case 'end of road': return turn + ' at the end of the road' + onto;
    default: return turn + onto;
  }
}

export function spokenDist(m) {
  const mi = m / 1609.344;
  if (mi < 0.15) return Math.round(m * 3.28084 / 100) * 100 + ' feet';
  if (mi < 0.95) return ({0.25: 'a quarter mile', 0.5: 'half a mile', 0.75: 'three quarters of a mile'})[Math.round(mi * 4) / 4] || 'a quarter mile';
  return Math.round(mi) + (Math.round(mi) === 1 ? ' mile' : ' miles');
}
