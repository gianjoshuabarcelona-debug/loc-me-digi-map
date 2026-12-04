'use strict';
// Place search for anywhere in the world, via OpenStreetMap Nominatim.
// Nominatim policy: identify the app, at most 1 request/second, no autocomplete. Results are cached.
const URL = 'https://nominatim.openstreetmap.org/search';
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 200;
const RATE_MAX = 10;
const RATE_WINDOW_MS = 60 * 1000;
const GAP_MS = 1100;
const LIMIT = 6;

// Nominatim type -> our tag, so a result gets the right icon. Anything else stays "Search result" (pin icon).
const TAGS = {
  school: 'School', college: 'School', university: 'School', kindergarten: 'School',
  place_of_worship: 'Worship', church: 'Worship',
  hospital: 'Health', clinic: 'Health', doctors: 'Health', pharmacy: 'Health',
  marketplace: 'Market', supermarket: 'Market', convenience: 'Market', mall: 'Market',
  townhall: 'Government', police: 'Government', government: 'Government', fire_station: 'Government',
  restaurant: 'Food', cafe: 'Food', fast_food: 'Food',
  bank: 'Services', atm: 'Services',
  bus_station: 'Transport', taxi: 'Transport', fuel: 'Fuel', station: 'Transport',
  beach: 'Beach', waterfall: 'Nature', peak: 'Nature', park: 'Nature', forest: 'Nature',
  viewpoint: 'Viewpoint', monument: 'Heritage', memorial: 'Heritage', ruins: 'Heritage', castle: 'Heritage', museum: 'Heritage',
};

const cache = new Map();
const hits = new Map();
let lastCall = 0;

// shortcut: fixed-window counter in memory, crude reset at 10k IPs; upgrade to a shared store if run on several instances
function overLimit(ip, now) {
  if (hits.size > 10000) hits.clear();
  let e = hits.get(ip);
  if (!e || now - e.start >= RATE_WINDOW_MS) hits.set(ip, (e = { start: now, n: 0 }));
  return ++e.n > RATE_MAX;
}

function toResult(r) {
  const lat = Number(r.lat);
  const lng = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !r.display_name) return null;
  const name = r.name || String(r.display_name).split(',')[0].trim();
  return { id: `pick-${r.place_id}`, name, tag: Object.hasOwn(TAGS, r.type) ? TAGS[r.type] : 'Search result', desc: r.display_name, lat, lng };
}

async function fetchResults(q) {
  // shortcut: spaces calls by sleeping, good enough for one server process
  const wait = lastCall + GAP_MS - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastCall = Date.now();
  const u = `${URL}?${new URLSearchParams({ q, format: 'jsonv2', limit: String(LIMIT) })}`;
  const r = await fetch(u, {
    headers: { 'User-Agent': 'LocMeDigiMap/1.0 (student project)', Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error('nominatim status');
  const list = await r.json();
  if (!Array.isArray(list)) throw new Error('nominatim shape');
  return list.map(toResult).filter(Boolean);
}

async function handleSearch(req, res) {
  const now = Date.now();
  if (overLimit(req.ip, now)) return res.status(429).json({ error: 'rate_limited' });
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 3 || q.length > 100) return res.status(400).json({ error: 'bad_request' });
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return res.json({ results: hit.results });
  try {
    const results = await fetchResults(q);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { results, at: now });
    res.json({ results });
  } catch {
    console.warn('Nominatim search failed');
    res.status(502).json({ error: 'search_unavailable' });
  }
}

function _reset() {
  cache.clear();
  hits.clear();
  lastCall = 0;
}

module.exports = { handleSearch, toResult, _reset };
