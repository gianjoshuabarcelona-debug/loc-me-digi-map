'use strict';
// OpenStreetMap places from Overpass. Fixed centre and radius, so the endpoint takes no input.
const CENTER = { lat: 14.1064, lng: 122.8731 };
const RADIUS_M = 2500;
const QUERY = `[out:json][timeout:20];nwr(around:${RADIUS_M},${CENTER.lat},${CENTER.lng})[name][~"^(amenity|shop|leisure|tourism|historic|office)$"~"."];out center 200;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RATE_MAX = 10;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_ITEMS = 150;
const SKIP_AMENITY = ['bench', 'waste_basket', 'parking', 'parking_space', 'bicycle_parking', 'vending_machine', 'post_box', 'shelter'];
const KIND_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'historic', 'office'];
const TAGS = {
  school: 'School', kindergarten: 'School', college: 'School',
  townhall: 'Government', police: 'Government', community_centre: 'Government', public_building: 'Government', office: 'Government',
  marketplace: 'Market', supermarket: 'Market', convenience: 'Market',
  doctors: 'Health', clinic: 'Health', hospital: 'Health', pharmacy: 'Health',
  place_of_worship: 'Worship', church: 'Worship',
  taxi: 'Transport', bus_station: 'Transport', fuel: 'Fuel',
  bank: 'Services', atm: 'Services',
  restaurant: 'Food', cafe: 'Food', fast_food: 'Food',
};

const hits = new Map();
let cached = null; // shortcut: one in-memory entry per process, upgrade to a shared store on several instances

// shortcut: fixed-window counter in memory, crude reset at 10k IPs; upgrade to a shared store if run on several instances
function overLimit(ip, now) {
  if (hits.size > 10000) hits.clear();
  let e = hits.get(ip);
  if (!e || now - e.start >= RATE_WINDOW_MS) hits.set(ip, (e = { start: now, n: 0 }));
  return ++e.n > RATE_MAX;
}

async function fetchElements() {
  for (const url of SERVERS) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': 'LocMeDigiMap/1.0 (student project)', Accept: '*/*', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: QUERY }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!r.ok) { console.warn(`Overpass ${new URL(url).host}: HTTP ${r.status}`); continue; }
      const elements = (await r.json())?.elements;
      if (Array.isArray(elements)) return elements;
    } catch (err) {
      console.warn(`Overpass ${new URL(url).host}: ${err.name} ${err.cause?.code ?? ''}`.trim()); // then try the next server
    }
  }
  return null;
}

function toPlace(el) {
  const tags = el.tags;
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!tags?.name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (SKIP_AMENITY.includes(tags.amenity)) return null;
  const kind = KIND_KEYS.map(k => tags[k]).find(Boolean);
  const place = { id: `osm-${el.type}-${el.id}`, name: tags.name, tag: Object.hasOwn(TAGS, kind) ? TAGS[kind] : 'Place', lat, lng };
  if (tags.description) place.desc = tags.description;
  if (tags.wikipedia) place.wikipedia = tags.wikipedia; // lets /api/info pick the exact article
  return place;
}

function toPlaces(elements) {
  const seen = new Map();
  for (const el of elements) {
    const p = toPlace(el);
    if (p && !seen.has(p.id)) seen.set(p.id, p);
    if (seen.size >= MAX_ITEMS) break;
  }
  return [...seen.values()];
}

async function handlePlaces(req, res) {
  const now = Date.now();
  if (overLimit(req.ip, now)) return res.status(429).json({ error: 'rate_limited' });
  if (cached && now - cached.at < CACHE_TTL_MS) return res.json({ places: cached.places });
  const elements = await fetchElements();
  if (elements) {
    cached = { places: toPlaces(elements), at: now };
    return res.json({ places: cached.places });
  }
  console.warn('Overpass request failed');
  if (cached) return res.json({ places: cached.places }); // stale result beats an error
  res.status(502).json({ error: 'places_unavailable' });
}

function _reset() {
  cached = null;
  hits.clear();
}

module.exports = { handlePlaces, _reset };
