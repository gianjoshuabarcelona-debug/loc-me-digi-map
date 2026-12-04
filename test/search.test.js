'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { handleSearch, toResult, _reset } = require('../routes/search');

const realFetch = globalThis.fetch;
const ip = '203.0.113.7';

function res() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    set() { return this; },
    json(b) { this.body = b; return this; },
  };
}

async function call(q) {
  const r = res();
  await handleSearch({ query: { q }, ip }, r);
  return r;
}

beforeEach(() => _reset());
afterEach(() => { globalThis.fetch = realFetch; });

test('toResult maps a Nominatim row and falls back to the first display_name part', () => {
  assert.deepEqual(
    toResult({ place_id: 42, name: 'Daet', display_name: 'Daet, Camarines Norte, Philippines', lat: '14.11', lon: '122.95' }),
    { id: 'pick-42', name: 'Daet', tag: 'Search result', desc: 'Daet, Camarines Norte, Philippines', lat: 14.11, lng: 122.95 },
  );
  assert.equal(toResult({ place_id: 7, display_name: 'Daet, Camarines Norte', lat: '14.11', lon: '122.95' }).name, 'Daet');
});

test('toResult returns null for non-numeric lat/lon or missing display_name', () => {
  assert.equal(toResult({ place_id: 1, display_name: 'A, X', lat: 'abc', lon: '2' }), null);
  assert.equal(toResult({ place_id: 1, display_name: 'A, X', lat: '1', lon: 'abc' }), null);
  assert.equal(toResult({ place_id: 1, lat: '1', lon: '2' }), null);
});

test('q shorter than 3, missing, or longer than 100 -> 400 and no upstream call', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  for (const q of ['ab', '', undefined, 'x'.repeat(101)]) {
    const r = await call(q);
    assert.equal(r.statusCode, 400);
    assert.deepEqual(r.body, { error: 'bad_request' });
  }
  assert.equal(calls, 0);
});

test('good q -> 200 with mapped results from Nominatim', async () => {
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = { url, opts };
    return { ok: true, status: 200, json: async () => [{ place_id: 1, name: 'A', display_name: 'A, X', lat: '1', lon: '2' }] };
  };
  const r = await call('Daet');
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, {
    results: [{ id: 'pick-1', name: 'A', tag: 'Search result', desc: 'A, X', lat: 1, lng: 2 }],
  });
  assert.ok(sent.url.includes('nominatim.openstreetmap.org/search'));
  assert.ok(sent.url.includes('q='));
  assert.ok(sent.url.includes('format=jsonv2'));
  assert.ok(sent.opts.headers['User-Agent'].length > 0);
});

test('same q in different letter case -> fetch called once (cache)', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => [{ place_id: 1, name: 'Daet', display_name: 'Daet, X', lat: '1', lon: '2' }] };
  };
  const first = await call('Daet');
  const second = await call('DAET');
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal(calls, 1);
});

test('upstream 500 -> 502 search_unavailable', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const r = await call('Daet');
  assert.equal(r.statusCode, 502);
  assert.deepEqual(r.body, { error: 'search_unavailable' });
});

test('more than 10 requests per minute from one ip -> 429', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  let last;
  for (let i = 0; i < 11; i++) last = await call('ab');
  assert.equal(last.statusCode, 429);
  assert.deepEqual(last.body, { error: 'rate_limited' });
  assert.equal(calls, 0);
});

test('toResult gives a place-type tag so the pin gets the right icon', () => {
  const base = { place_id: 9, display_name: 'A, X', lat: '1', lon: '2' };
  assert.equal(toResult({ ...base, type: 'school' }).tag, 'School');
  assert.equal(toResult({ ...base, type: 'waterfall' }).tag, 'Nature');
  assert.equal(toResult({ ...base, type: 'unknown_thing' }).tag, 'Search result');
});
