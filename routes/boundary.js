'use strict';
// Outline of the San Vicente municipality, fetched once from Nominatim and cached.
// To skip the lookup (or fix a wrong result), put a GeoJSON geometry in data/boundary.json.
const fs = require('node:fs');
const path = require('node:path');
const file = () => process.env.BOUNDARY_FILE || path.join(__dirname, '..', 'data', 'boundary.json');
const URL = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
  city: 'San Vicente', state: 'Camarines Norte', country: 'Philippines',
  format: 'jsonv2', polygon_geojson: '1', polygon_threshold: '0.0003', limit: '5',
});
const OK_MS = 24 * 60 * 60 * 1000;
const FAIL_MS = 5 * 60 * 1000;

let cached = null; // { geometry|null, at }

function pick(list) {
  if (!Array.isArray(list)) return null;
  const hit = list.find(r => /Polygon$/.test(r.geojson?.type) && /Camarines Norte/i.test(r.display_name || ''));
  return hit ? hit.geojson : null;
}

async function handleBoundary(req, res) {
  const now = Date.now();
  if (!cached) { try { cached = { geometry: JSON.parse(fs.readFileSync(file(), 'utf8')), at: Infinity }; } catch { /* no file: use Nominatim */ } }
  if (cached && now - cached.at < (cached.geometry ? OK_MS : FAIL_MS)) {
    return cached.geometry ? res.json({ geometry: cached.geometry }) : res.status(502).json({ error: 'boundary_unavailable' });
  }
  try {
    const r = await fetch(URL, {
      headers: { 'User-Agent': 'LocMeDigiMap/1.0 (student project)', Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`Nominatim status ${r.status}`);
    const geometry = pick(await r.json());
    if (!geometry) throw new Error('no polygon');
    cached = { geometry, at: now };
    res.json({ geometry });
  } catch (err) {
    console.warn('Boundary lookup failed:', err.message);
    cached = { geometry: null, at: now }; // shortcut: negative cache so a Nominatim outage isn't hammered
    res.status(502).json({ error: 'boundary_unavailable' });
  }
}

function _reset() { cached = null; }

module.exports = { handleBoundary, pick, _reset };
