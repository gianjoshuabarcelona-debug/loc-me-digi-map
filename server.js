'use strict';
const path = require('path');
const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1); // on Render, req.ip must be the visitor, not the proxy (rate limits use it)
app.use(express.json());

app.use('/api', require('./routes/api'));

// Leaflet served locally (no CDN)
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules/leaflet/dist')));

// Frontend
app.use(express.static(path.join(__dirname, 'public')));

// Unknown API paths -> JSON 404
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.listen(PORT, () => {
  console.log(`Loc Me Digi-Map running at http://localhost:${PORT}`);
});
