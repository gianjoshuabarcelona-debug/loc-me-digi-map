'use strict';
const express = require('express');
const { handleRoute } = require('./route');
const { handlePlaces } = require('./places');
const { handleSearch } = require('./search');
const { handleBoundary } = require('./boundary');
const { handleInfo } = require('./info');
const router = express.Router();

const db = require('../db');

router.get('/health', (req, res) => res.json({ status: 'ok' }));

router.get('/route', handleRoute);

router.get('/places', handlePlaces);

router.get('/search', handleSearch);

router.get('/boundary', handleBoundary);
router.get('/barangays', (req, res) => res.json(db.barangays()));

router.get('/info', handleInfo);

router.get('/destinations', (req, res) => res.json(db.destinations()));

router.get('/destinations/:id', (req, res) => {
  const d = db.destination(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'Destination not found' });
  res.json(d);
});

module.exports = router;
