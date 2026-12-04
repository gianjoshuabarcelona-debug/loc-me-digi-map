'use strict';
process.env.DB_FILE = ':memory:'; // before requiring db.js, so tests never touch data/locme.db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../db');

test('destinations come back from the database exactly as in the seed JSON (incl. extra fields)', () => {
  const seed = require('../data/destinations.json');
  const rows = db.destinations();
  assert.equal(rows.length, seed.length);
  for (const s of seed) assert.deepEqual(rows.find(r => r.id === s.id), s);
});

test('destination(id) finds one, and returns undefined for an unknown id', () => {
  assert.equal(db.destination(db.destinations()[0].id).name, db.destinations()[0].name);
  assert.equal(db.destination(999999), undefined);
});

test('barangays come back as the same GeoJSON FeatureCollection', () => {
  const seed = require('../data/barangays.json');
  const fc = db.barangays();
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, seed.features.length);
  for (const s of seed.features) assert.deepEqual(fc.features.find(f => f.properties.name === s.properties.name), s);
});
