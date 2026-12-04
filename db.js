'use strict';
// SQLite database (built into Node 22.13+, no extra package). The JSON files in data/ seed the
// tables the first time the server starts; after that the API reads from the database.
// shortcut: data/locme.db is a local file; on a host with a temporary disk it is rebuilt from the JSON on each deploy.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data', 'locme.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS destinations (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    tag TEXT NOT NULL,
    description TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    extra TEXT NOT NULL DEFAULT '{}'      -- any other fields from the JSON (for example the barangay list)
  );
  CREATE TABLE IF NOT EXISTS barangays (
    name TEXT PRIMARY KEY,
    center_lat REAL NOT NULL,
    center_lng REAL NOT NULL,
    area_km2 REAL,
    photos TEXT NOT NULL DEFAULT '[]',    -- JSON list of { src, credit }
    extra TEXT NOT NULL DEFAULT '{}',     -- other properties from the JSON (for example label_position)
    geometry TEXT NOT NULL                -- GeoJSON Polygon or MultiPolygon
  );
`);

const seedFile = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', name), 'utf8'));
const isEmpty = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n === 0;

function seed() {
  db.exec('BEGIN');
  try {
    if (isEmpty('destinations')) {
      const ins = db.prepare('INSERT INTO destinations (id, name, tag, description, lat, lng, extra) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const { id, name, tag, desc, lat, lng, ...extra } of seedFile('destinations.json')) {
        ins.run(id, name, tag, desc ?? null, lat, lng, JSON.stringify(extra));
      }
    }
    if (isEmpty('barangays')) {
      const ins = db.prepare('INSERT INTO barangays (name, center_lat, center_lng, area_km2, photos, extra, geometry) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const f of seedFile('barangays.json').features) {
        const { name, center, area_km2, photos, ...extra } = f.properties;
        ins.run(name, center[0], center[1], area_km2 ?? null, JSON.stringify(photos || []), JSON.stringify(extra), JSON.stringify(f.geometry));
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
seed();

const toDestination = ({ description, extra, ...d }) => ({ ...d, desc: description, ...JSON.parse(extra) });

const destinations = () => db.prepare('SELECT * FROM destinations ORDER BY id').all().map(toDestination);
const destination = id => {
  const row = db.prepare('SELECT * FROM destinations WHERE id = ?').get(id);
  return row ? toDestination(row) : undefined;
};
const barangays = () => ({
  type: 'FeatureCollection',
  features: db.prepare('SELECT * FROM barangays ORDER BY name').all().map(r => ({
    type: 'Feature',
    properties: { name: r.name, center: [r.center_lat, r.center_lng], area_km2: r.area_km2, photos: JSON.parse(r.photos), ...JSON.parse(r.extra) },
    geometry: JSON.parse(r.geometry),
  })),
});

module.exports = { destinations, destination, barangays };
