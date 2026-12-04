'use strict';
// Runs the real server code against the real internet and says what works.
//   npm run check                 -> checks every outside service
//   npm run check -- --save       -> also saves the San Vicente outline to data/boundary.json (no lookup needed afterwards)
const fs = require('node:fs');
const path = require('node:path');
const { handleBoundary } = require('../routes/boundary');
const { handlePlaces } = require('../routes/places');
const { handleSearch } = require('../routes/search');
const { handleInfo } = require('../routes/info');
const { handleRoute } = require('../routes/route');

const save = process.argv.includes('--save');
const CHURCH = { lat: 14.1061752, lng: 122.8730105 };
const HALL = { lat: 14.1066813, lng: 122.873037 };

async function call(handler, query) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ ip: 'check', query }, res);
  return res;
}

const checks = [
  ['Outline of San Vicente (Nominatim)', async () => {
    const r = await call(handleBoundary, {});
    if (r.statusCode !== 200) return `HTTP ${r.statusCode}`;
    const g = r.body.geometry;
    const n = JSON.stringify(g.coordinates).split('],[').length;
    if (save) { fs.writeFileSync(path.join(__dirname, '..', 'data', 'boundary.json'), JSON.stringify(g)); }
    return { ok: `${g.type}, ${n} points${save ? ', saved to data/boundary.json' : ''}` };
  }],
  ['Other places in town (Overpass)', async () => {
    const r = await call(handlePlaces, {});
    return r.statusCode === 200 ? { ok: `${r.body.places.length} places` } : `HTTP ${r.statusCode}`;
  }],
  ['Search anywhere (Nominatim)', async () => {
    const r = await call(handleSearch, { q: 'Daet Camarines Norte' });
    return r.statusCode === 200 && r.body.results.length ? { ok: `${r.body.results.length} results, first: ${r.body.results[0].name}` } : `HTTP ${r.statusCode}, ${r.body?.results?.length ?? 0} results`;
  }],
  ['Photos and details: church (Wikipedia + Commons)', async () => {
    const r = await call(handleInfo, { name: 'St. Vincent Ferrer Parish Church', ...CHURCH });
    return r.statusCode === 200 ? { ok: `${r.body.photos.length} photos, description: ${r.body.description ? 'yes' : 'none'}` } : `HTTP ${r.statusCode}`;
  }],
  ['Road route church -> municipal hall (ORS, then OSRM)', async () => {
    const r = await call(handleRoute, { fromLat: String(CHURCH.lat), fromLng: String(CHURCH.lng), toLat: String(HALL.lat), toLng: String(HALL.lng), mode: 'driving' });
    return r.statusCode === 200 ? { ok: `${Math.round(r.body.distance)} m, ${r.body.steps.length} steps` } : `HTTP ${r.statusCode}`;
  }],
];

(async () => {
  let failed = 0;
  for (const [name, run] of checks) {
    try {
      const out = await run();
      if (out.ok) console.log(`PASS  ${name}: ${out.ok}`);
      else { failed++; console.log(`FAIL  ${name}: ${out} (the reason is printed just above this line)`); }
    } catch (err) { failed++; console.log(`FAIL  ${name}: ${err.message}`); }
  }
  console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
})();
