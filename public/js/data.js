// Map tiles (OpenStreetMap, online).
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const ATTRIBUTION = '&copy; OpenStreetMap contributors | Routes: OpenRouteService, OSRM | Boundaries: NAMRIA, PSA via OCHA (CC BY-IGO)';

// San Vicente, Camarines Norte (source: philatlas.com)
export const CENTER = [14.1064, 122.8731];
export const WIDE_ZOOM = 12;   // phone preview
export const CLOSE_ZOOM = 15;  // open map

// "You are here". Starts at the town center until the browser location is accepted (see map.js).
export const YOU = { lat: CENTER[0], lng: CENTER[1] };

// Filled from GET /api/destinations by loadDestinations(). Filled in place so importers see it.
export const DESTINATIONS = [];

// Optional extra places from OpenStreetMap (loaded on demand, shown as small dots).
export const EXTRAS = [];

// The 9 barangays, filled by loadBarangays(). Searchable and open in Details like any place.
export const BARANGAYS = [];
export const GOV_PAGE = 'https://sanvicentecamnorte.gov.ph/about-us/';

// The API has no icon or colour, so the look comes from the destination's tag.
export const TAG_STYLES = {
  Beach:     { icon: '🏖️', bg: '#bfe6ee' },
  Nature:    { icon: '🌿', bg: '#cfe9cf' },
  Adventure: { icon: '🧗', bg: '#f5ddc1' },
  Resort:    { icon: '🏡', bg: '#d5eee3' },
  Campsite:  { icon: '⛺', bg: '#e6ead1' },
  Heritage:  { icon: '⛪', bg: '#f3e2c4' },
  Viewpoint: { icon: '🌄', bg: '#f9d7c9' },
  Market:    { icon: '🛒', bg: '#f9e6b8' },
  Health:    { icon: '🏥', bg: '#f6d3d3' },
  School:    { icon: '🏫', bg: '#dbe4f7' },
  Landmark:  { icon: '🌳', bg: '#d7ead2' },
  Government:{ icon: '🏛️', bg: '#e3e0f3' },
  Transport: { icon: '🛺', bg: '#f1e3c9' },
  Worship:   { icon: '⛪', bg: '#f3e2c4' },
  Agriculture:{ icon: '🌾', bg: '#e6ead1' },
  Services:  { icon: '🏦', bg: '#e3eef3' },
  Food:      { icon: '🍽️', bg: '#f9e1cf' },
  Fuel:      { icon: '⛽', bg: '#f6e3b8' },
  Barangay:  { icon: '🏘️', bg: '#e3e8d2' }
};
const DEFAULT_STYLE = { icon: '📍', bg: '#e6eef0' };

export function styleFor(tag) {
  return Object.hasOwn(TAG_STYLES, tag) ? TAG_STYLES[tag] : DEFAULT_STYLE;
}

export async function loadDestinations() {
  const res = await fetch('/api/destinations');
  if (!res.ok) throw new Error(`destinations ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list)) throw new Error('destinations: expected an array');
  DESTINATIONS.splice(0, DESTINATIONS.length, ...list);
  return DESTINATIONS;
}

// Loads nearby OpenStreetMap places into EXTRAS, skipping ones we already curate.
export async function loadPlaces() {
  const res = await fetch('/api/places', { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`places ${res.status}`);
  const { places } = await res.json();
  if (!Array.isArray(places)) throw new Error('places: expected an array');
  const same = p => DESTINATIONS.some(d =>
    d.name.toLowerCase() === p.name.toLowerCase() ||
    (Math.abs(d.lat - p.lat) < 0.0003 && Math.abs(d.lng - p.lng) < 0.0003)); // about 30 m
  const picks = EXTRAS.filter(p => String(p.id).startsWith('pick-')); // a chosen spot or search result stays
  EXTRAS.splice(0, EXTRAS.length, ...picks, ...places.filter(p => !same(p)));
  return EXTRAS;
}

// A place the visitor picked (map click or search result). Lives in EXTRAS so details and directions just work.
export function addPick(d) {
  const i = EXTRAS.findIndex(p => p.id === d.id);
  if (i >= 0) EXTRAS.splice(i, 1);
  EXTRAS.unshift(d);
  return d;
}

export function makePin(lat, lng) {
  return { id: 'pick-pin', name: 'Chosen place', tag: 'Map pin', desc: `A spot you chose on the map (${lat.toFixed(5)}, ${lng.toFixed(5)}).`, lat, lng };
}

// Search any place name worldwide (our server asks OpenStreetMap Nominatim).
export async function searchMap(q) {
  const res = await fetch(`/api/search?${new URLSearchParams({ q })}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`search ${res.status}`);
  const { results } = await res.json();
  if (!Array.isArray(results)) throw new Error('search: expected an array');
  for (let i = EXTRAS.length - 1; i >= 0; i--) if (String(EXTRAS[i].id).startsWith('pick-') && EXTRAS[i].id !== 'pick-pin') EXTRAS.splice(i, 1);
  EXTRAS.unshift(...results);
  return results;
}

// Outline of the municipality as a GeoJSON geometry (optional; the map works without it).
export async function loadBoundary() {
  const res = await fetch('/api/boundary', { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`boundary ${res.status}`);
  return (await res.json()).geometry;
}

// Barangay boundaries as a GeoJSON FeatureCollection (optional, like the outline).
export async function loadBarangays() {
  const res = await fetch('/api/barangays', { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`barangays ${res.status}`);
  const fc = await res.json();
  BARANGAYS.splice(0, BARANGAYS.length, ...fc.features.map(f => ({
    id: `brgy-${f.properties.name.toLowerCase().replace(/\W+/g, '-')}`,
    name: `Barangay ${f.properties.name}`,
    tag: 'Barangay',
    lat: (f.properties.label_position || f.properties.center)[0],
    lng: (f.properties.label_position || f.properties.center)[1],
    desc: `A barangay of San Vicente, Camarines Norte.${f.properties.area_km2 ? ` About ${f.properties.area_km2} km².` : ''}`,
    photos: f.properties.photos || [],
  })));
  return fc;
}

// Description and photos for a place (Wikipedia and Wikimedia Commons, via our server).
export async function loadInfo(d) {
  const q = new URLSearchParams({ name: d.name, lat: d.lat, lng: d.lng });
  if (d.wikipedia) q.set('wikipedia', d.wikipedia);
  const res = await fetch(`/api/info?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`info ${res.status}`);
  return res.json();
}
