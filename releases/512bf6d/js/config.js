// All tunable numbers and outside services live here, so a future native app
// (or a paid provider) can swap them without touching the logic.
export const SERVICES = {
  tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  router: 'https://router.project-osrm.org/route/v1/driving/', // public demo server: no SLA, light use only
  geocoder: 'https://photon.komoot.io/api/',                  // public Photon: fair use only
  geocoderFallback: 'https://nominatim.openstreetmap.org/search', // used only if Photon fails, on Enter
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'], // nearby businesses and categories
  mapStyle: 'https://tiles.openfreemap.org/styles/positron', // free vector map, no key; recoloured in mapstyle.js
  timeoutMs: 10000,
  // Live traffic (owner-approved Dec 17). Public, URL-restricted Mapbox token, set by the owner.
  // Empty = no traffic: routes come from the OSRM demo server as before.
  mapbox: {token: 'pk.eyJ1IjoibWl0Y2hpZnlvIiwiYSI6ImNteHJqYzN5MjAwNmYyeW9pMGoyam9zeGkifQ.yCDE5S4KKIaRwI7DhuN6xA', directions: 'https://api.mapbox.com/directions/v5/mapbox/driving-traffic/', timeoutMs: 6000},
};

export const GPS = {
  maxAccuracyM: 30,        // fixes worse than this never count toward distance or speed records
  maxSpeedMs: 67,          // ~150 mph: anything faster is treated as a GPS glitch
  maxAccelMs2: 8,          // ~0-60 mph in 3.4 s: harder jumps between fixes are glitches
  movingSpeedMs: 1.3,      // ~3 mph: below this the car counts as stopped
  maxGapS: 30,             // a longer gap between fixes is not counted as moving time
  sustainSamples: 3,       // top speed must hold for this many fixes in a row
  speedAgreeMs: 6,         // phone-reported vs position-derived speed must agree within ~13 mph
  minSampleGapS: 0.5,      // fixes closer together than this are duplicates
};

export const NAV = {
  arriveRadiusM: 35,
  offRouteM: 55,
  offRouteFixes: 3,
  rerouteCooldownMs: 12000,
  gpsLostS: 10,            // no fix for this long: "GPS signal lost"
  weakAccuracyM: 50,       // fixes less accurate than this never count toward off-route, and voice pauses
  maxAlternatives: 3,      // route choices shown in the preview
};

export const STATS = {
  minTripsForPattern: 3,   // no time-of-day comparison until there are this many matching trips
  sameDestinationM: 200,
};
