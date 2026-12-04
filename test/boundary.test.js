'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const polygonClipping = require('polygon-clipping');
const { handleBoundary, pick, _reset } = require('../routes/boundary');

const realFetch = globalThis.fetch;
const res = () => ({ statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const poly = { type: 'Polygon', coordinates: [[[122.8, 14.1], [122.9, 14.1], [122.9, 14.2], [122.8, 14.1]]] };

beforeEach(() => { process.env.BOUNDARY_FILE = '/nonexistent/boundary.json'; _reset(); });
afterEach(() => { globalThis.fetch = realFetch; });

test('pick takes the first polygon in Camarines Norte and skips points and other provinces', () => {
  const list = [
    { display_name: 'San Vicente, Palawan', geojson: poly },
    { display_name: 'San Vicente, Camarines Norte', geojson: { type: 'Point', coordinates: [1, 2] } },
    { display_name: 'San Vicente, Camarines Norte, Philippines', geojson: poly },
  ];
  assert.equal(pick(list), poly);
  assert.equal(pick([]), null);
  assert.equal(pick('x'), null);
});

test('200 with the geometry, then cached (one upstream call)', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, json: async () => [{ display_name: 'San Vicente, Camarines Norte', geojson: poly }] }; };
  const a = res(); await handleBoundary({}, a);
  const b = res(); await handleBoundary({}, b);
  assert.equal(a.statusCode, 200);
  assert.deepEqual(b.body, { geometry: poly });
  assert.equal(calls, 1);
});

test('upstream failure -> 502, and a retry within 5 minutes does not call upstream again', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('down'); };
  const a = res(); await handleBoundary({}, a);
  const b = res(); await handleBoundary({}, b);
  assert.equal(a.statusCode, 502);
  assert.deepEqual(b.body, { error: 'boundary_unavailable' });
  assert.equal(calls, 1);
});

test('saved data/boundary.json is served with no upstream call', async () => {
  delete process.env.BOUNDARY_FILE; _reset();
  globalThis.fetch = async () => { throw new Error('should not be called'); };
  const a = res(); await handleBoundary({}, a);
  assert.equal(a.statusCode, 200);
  assert.equal(a.body.geometry.type, 'Polygon');
});

test('barangays.json: 9 named barangays, each with a centre and a photos list', () => {
  const fc = require('../data/barangays.json');
  assert.equal(fc.features.length, 9);
  for (const f of fc.features) {
    assert.ok(f.properties.name && f.properties.center.length === 2 && Array.isArray(f.properties.photos));
  }
});

test('all barangay labels use explicit map positions inside their own boundaries', async () => {
  const fc = require('../data/barangays.json');
  globalThis.fetch = async () => ({ ok: true, json: async () => fc });
  const { BARANGAYS, loadBarangays } = await import('../public/js/data.js');

  await loadBarangays();
  assert.equal(BARANGAYS.length, fc.features.length);
  for (const feature of fc.features) {
    const position = feature.properties.label_position;
    assert.ok(Array.isArray(position) && position.length === 2, `${feature.properties.name} needs a label position`);
    const [lat, lng] = position;
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const insideRing = ring => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    };
    assert.ok(polygons.some(polygon => insideRing(polygon[0])), `${feature.properties.name} label is outside its boundary`);
  }
  for (const [name, position] of [
    ['Barangay Asdum', [14.09384, 122.85208]],
    ['Barangay Cabanbanan', [14.1193893, 122.8837413]],
    ['Barangay Calabagas', [14.1193515, 122.8703828]],
    ['Barangay Fabrica', [14.0735545, 122.8525362]],
    ['Barangay Iraya Sur', [14.0551845, 122.85176]],
    ['Barangay Man-Ogob', [14.0889162, 122.8855096]],
    ['Barangay San Jose', [14.0733932, 122.8680999]],
  ]) {
    const barangay = BARANGAYS.find(b => b.name === name);
    assert.deepEqual([barangay.lat, barangay.lng], position);
  }
  assert.deepEqual(fc.features.find(f => f.properties.name === 'San Jose').properties.center, [14.08074, 122.86628]);
});

test('every barangay geometry stays within the San Vicente municipal boundary', () => {
  const boundary = require('../data/boundary.json');
  const fc = require('../data/barangays.json');
  for (const f of fc.features) {
    const outside = polygonClipping.difference(f.geometry.coordinates, boundary.coordinates);
    assert.equal(outside.length, 0, `${f.properties.name} extends outside the municipality`);
  }
});

test('Cabanbanan border follows the northern municipal boundary bend', () => {
  const boundary = require('../data/boundary.json');
  const fc = require('../data/barangays.json');
  const municipalBend = boundary.coordinates[0].find(([lng, lat]) => lng === 122.89013 && lat === 14.13672);
  const cabanbanan = fc.features.find(f => f.properties.name === 'Cabanbanan');
  assert.ok(municipalBend, 'municipal boundary bend exists');
  assert.ok(cabanbanan.geometry.coordinates[0].some(([lng, lat]) => lng === municipalBend[0] && lat === municipalBend[1]),
    'Cabanbanan border includes the municipal boundary bend');
});
