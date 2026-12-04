'use strict';
const fs = require('node:fs');
const path = require('node:path');
const polygonClipping = require('polygon-clipping');

const root = path.join(__dirname, '..');
const boundaryFile = path.join(root, 'data', 'boundary.json');
const barangaysFile = path.join(root, 'data', 'barangays.json');
const boundary = JSON.parse(fs.readFileSync(boundaryFile, 'utf8'));
const barangays = JSON.parse(fs.readFileSync(barangaysFile, 'utf8'));

if (boundary.type !== 'Polygon') throw new Error('Expected the municipal boundary to be a Polygon');

for (const feature of barangays.features) {
  const clipped = polygonClipping.intersection(feature.geometry.coordinates, boundary.coordinates);
  if (!clipped.length) throw new Error(`${feature.properties.name} does not intersect the municipal boundary`);
  feature.geometry = {
    type: clipped.length === 1 ? 'Polygon' : 'MultiPolygon',
    coordinates: clipped.length === 1 ? clipped[0] : clipped,
  };
}

fs.writeFileSync(barangaysFile, `${JSON.stringify(barangays)}\n`);
console.log(`Clipped ${barangays.features.length} barangay geometries to San Vicente's municipal boundary.`);
