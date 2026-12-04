'use strict';
// OpenRouteService proxy. The key lives in env ORS_API_KEY and is never echoed back or logged.
const PROFILES = { driving: 'driving-car', walking: 'foot-walking', cycling: 'cycling-regular' };
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
const RATE_MAX = 20;
const RATE_WINDOW_MS = 60 * 1000;

const cache = new Map();
const hits = new Map();

function num(v, min, max) {
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function parseQuery(q) {
  const from = { lat: num(q.fromLat, -90, 90), lng: num(q.fromLng, -180, 180) };
  const to = { lat: num(q.toLat, -90, 90), lng: num(q.toLng, -180, 180) };
  const mode = Object.hasOwn(PROFILES, q.mode) ? q.mode : null;
  if (from.lat === null || from.lng === null || to.lat === null || to.lng === null || !mode) return null;
  return { mode, from, to };
}

// shortcut: fixed-window counter in memory, crude reset at 10k IPs; upgrade to a shared store if run on several instances
function overLimit(ip, now) {
  if (hits.size > 10000) hits.clear();
  let e = hits.get(ip);
  if (!e || now - e.start >= RATE_WINDOW_MS) hits.set(ip, (e = { start: now, n: 0 }));
  return ++e.n > RATE_MAX;
}

function cacheGet(key, now) {
  const e = cache.get(key);
  if (!e) return null;
  if (now - e.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return e.value;
}

function cacheSet(key, value, now) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { value, at: now });
}

async function callOrs(key, { mode, from, to }) {
  const r = await fetch(`https://api.heigit.org/openrouteservice/v2/directions/${PROFILES[mode]}/geojson`, {
    method: 'POST',
    headers: { Authorization: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ coordinates: [[from.lng, from.lat], [to.lng, to.lat]], instructions: true, language: 'en' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) {
    // Keep only the numeric status and ORS error code for the server log; never the body or the key.
    const body = await r.json().catch(() => null);
    throw Object.assign(new Error('ors status'), { status: r.status, code: body?.error?.code });
  }
  const f = (await r.json()).features?.[0];
  const sum = f?.properties?.summary;
  const steps = f?.properties?.segments?.[0]?.steps;
  if (!Array.isArray(f?.geometry?.coordinates) || !Array.isArray(steps) ||
      !Number.isFinite(sum?.distance) || !Number.isFinite(sum?.duration)) throw new Error('ors shape');
  return {
    mode,
    distance: sum.distance,
    duration: sum.duration,
    path: f.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    steps: steps.map(s => ({ text: s.instruction, distance: s.distance })),
  };
}

// Backup engine: public OSRM servers, no key. They ask for an identifying User-Agent and at most 1 request/second.
const OSRM = {
  driving: 'https://routing.openstreetmap.de/routed-car',
  walking: 'https://routing.openstreetmap.de/routed-foot',
  cycling: 'https://routing.openstreetmap.de/routed-bike',
};

function osrmText({ maneuver: m = {}, name }) {
  const on = name ? ` onto ${name}` : '';
  if (m.type === 'arrive') return 'Arrive at your destination';
  if (m.type === 'depart') return name ? `Head out on ${name}` : 'Head out';
  if (m.type === 'roundabout' || m.type === 'rotary') return `Enter the roundabout${on}`;
  if (m.type === 'turn' || m.type === 'end of road' || m.type === 'fork') return `Turn ${m.modifier || 'ahead'}${on}`;
  return `Continue${m.modifier && m.modifier !== 'straight' ? ' ' + m.modifier : ''}${on}`;
}

async function callOsrm({ mode, from, to }) {
  const url = `${OSRM[mode]}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const r = await fetch(url, {
    headers: { 'User-Agent': 'LocMeDigiMap-student-project/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw Object.assign(new Error('osrm status'), { status: r.status });
  const data = await r.json();
  const route = data.code === 'Ok' ? data.routes?.[0] : null;
  const steps = route?.legs?.[0]?.steps;
  if (!Array.isArray(route?.geometry?.coordinates) || !Array.isArray(steps) ||
      !Number.isFinite(route.distance) || !Number.isFinite(route.duration)) throw new Error('osrm shape');
  return {
    mode,
    distance: route.distance,
    duration: route.duration,
    path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    steps: steps.map(st => ({ text: osrmText(st), distance: st.distance })),
  };
}

async function handleRoute(req, res) {
  if (overLimit(req.ip, Date.now())) return res.status(429).json({ error: 'rate_limited' });
  const p = parseQuery(req.query);
  if (!p) return res.status(400).json({ error: 'bad_request' });
  const key = process.env.ORS_API_KEY;
  const ck = `${p.mode}|${p.from.lat.toFixed(5)},${p.from.lng.toFixed(5)}|${p.to.lat.toFixed(5)},${p.to.lng.toFixed(5)}`;
  const now = Date.now();
  const cached = cacheGet(ck, now);
  if (cached) return res.json(cached);
  let route;
  try {
    if (!key) throw new Error('no key'); // no ORS key: go straight to the keyless backup
    route = await callOrs(key, p);
  } catch (err) {
    if (key) console.warn(`ORS route request failed (${p.mode}): ${err.status ?? err.name} ${err.code ?? ''}`.trim());
    try {
      route = await callOsrm(p);
    } catch (err2) {
      console.warn(`OSRM route request failed (${p.mode}): ${err2.status ?? err2.name}`);
      return res.status(502).json({ error: 'route_unavailable' });
    }
  }
  cacheSet(ck, route, now);
  res.json(route);
}

function _reset() {
  cache.clear();
  hits.clear();
}

module.exports = { handleRoute, _reset };
