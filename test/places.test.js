'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { handlePlaces, _reset } = require('../routes/places');

const realFetch = globalThis.fetch;
const ip = '203.0.113.9';
const URL_A = 'https://overpass-api.de/api/interpreter';
const URL_B = 'https://overpass.kumi.systems/api/interpreter';

function res() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

function reply(status, body) {
  return async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
}

async function call() {
  const r = res();
  await handlePlaces({ ip }, r);
  return r;
}

const ELEMENTS = [
  { type: 'node', id: 1, lat: 14.11, lon: 122.87, tags: { name: 'Sunrise Cafe', amenity: 'cafe' } },
  { type: 'way', id: 2, center: { lat: 14.10, lon: 122.88 }, tags: { name: 'Central School', amenity: 'school' } },
  { type: 'node', id: 3, lat: 14.1, lon: 122.87, tags: { amenity: 'cafe' } },
  { type: 'node', id: 4, lat: 14.1, lon: 122.87, tags: { name: 'Park Bench', amenity: 'bench' } },
  { type: 'node', id: 5, tags: { name: 'No Coords', shop: 'supermarket' } },
];

beforeEach(() => _reset());
afterEach(() => { globalThis.fetch = realFetch; });

test('good reply maps node and way, drops unnamed, bench and no-coordinate elements', async () => {
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = { url, opts };
    return { ok: true, status: 200, json: async () => ({ elements: ELEMENTS }) };
  };
  const r = await call();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, {
    places: [
      { id: 'osm-node-1', name: 'Sunrise Cafe', tag: 'Food', lat: 14.11, lng: 122.87 },
      { id: 'osm-way-2', name: 'Central School', tag: 'School', lat: 14.10, lng: 122.88 },
    ],
  });
  assert.equal(sent.url, URL_A);
  assert.equal(sent.opts.headers['User-Agent'], 'LocMeDigiMap/1.0 (student project)');
});

test('first server non-ok, second works -> 200 from the second', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    if (url === URL_A) return { ok: false, status: 504, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ elements: ELEMENTS }) };
  };
  const r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.places.length, 2);
  assert.deepEqual(urls, [URL_A, URL_B]);
});

test('both servers fail with nothing cached -> 502 places_unavailable', async () => {
  globalThis.fetch = reply(500, {});
  const r = await call();
  assert.equal(r.statusCode, 502);
  assert.deepEqual(r.body, { error: 'places_unavailable' });
});

test('second call is served from cache', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => ({ elements: ELEMENTS }) }; };
  await call();
  const r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.places.length, 2);
  assert.equal(calls, 1);
});

test('more than 10 calls in a minute -> 429', async () => {
  globalThis.fetch = reply(200, { elements: ELEMENTS });
  let last;
  for (let i = 0; i < 11; i++) last = await call();
  assert.equal(last.statusCode, 429);
  assert.deepEqual(last.body, { error: 'rate_limited' });
});
