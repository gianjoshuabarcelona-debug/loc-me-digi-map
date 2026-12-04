'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { handleRoute, _reset } = require('../routes/route');

const realFetch = globalThis.fetch;
const ip = '203.0.113.7';
const good = { fromLat: '14.2', fromLng: '121.1', toLat: '14.3', toLng: '121.2', mode: 'driving' };
const ORS_OK = {
  features: [{
    geometry: { coordinates: [[121.1, 14.2], [121.2, 14.3]] },
    properties: {
      summary: { distance: 1234.5, duration: 300 },
      segments: [{ steps: [{ instruction: 'Head north', distance: 1000 }, { instruction: 'Arrive', distance: 234.5 }] }],
    },
  }],
};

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

async function call(query) {
  const r = res();
  await handleRoute({ query, ip }, r);
  return r;
}

beforeEach(() => { _reset(); process.env.ORS_API_KEY = 'test-key'; });
afterEach(() => { globalThis.fetch = realFetch; delete process.env.ORS_API_KEY; });

test('bad params -> 400 and no upstream call', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; };
  for (const q of [
    { ...good, fromLat: '999' },
    { ...good, toLng: 'abc' },
    { ...good, fromLat: undefined },
    { ...good, mode: 'flying' },
  ]) {
    const r = await call(q);
    assert.equal(r.statusCode, 400);
    assert.deepEqual(r.body, { error: 'bad_request' });
  }
  assert.equal(calls, 0);
});

test('missing ORS_API_KEY -> the OSRM backup still answers, ORS is not called', async () => {
  delete process.env.ORS_API_KEY;
  const urls = [];
  globalThis.fetch = async url => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ code: 'Ok', routes: [{ distance: 10, duration: 5, geometry: { coordinates: [[121.1, 14.2], [121.2, 14.3]] }, legs: [{ steps: [{ distance: 10, name: '', maneuver: { type: 'arrive' } }] }] }] }) };
  };
  const r = await call(good);
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.distance, 10);
  assert.ok(urls.length === 1 && urls[0].includes('routing.openstreetmap.de'));
});

test('good ORS reply is mapped to the documented shape', async () => {
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = { url, opts };
    return { ok: true, status: 200, json: async () => ORS_OK };
  };
  const r = await call(good);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, {
    mode: 'driving',
    distance: 1234.5,
    duration: 300,
    path: [[14.2, 121.1], [14.3, 121.2]],
    steps: [{ text: 'Head north', distance: 1000 }, { text: 'Arrive', distance: 234.5 }],
  });
  assert.equal(sent.url, 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson');
  assert.equal(sent.opts.headers.Authorization, 'test-key');
  assert.deepEqual(JSON.parse(sent.opts.body).coordinates, [[121.1, 14.2], [121.2, 14.3]]);
});

test('ORS 500 -> 502 route_unavailable', async () => {
  globalThis.fetch = reply(500, { error: 'upstream' });
  const r = await call(good);
  assert.equal(r.statusCode, 502);
  assert.deepEqual(r.body, { error: 'route_unavailable' });
});

test('the API key never appears in any response body', async () => {
  const cases = [
    [good, async () => { throw new Error('connect failed for test-key'); }],
    [{ ...good, mode: 'nope' }, null],
    [good, reply(500, { key: 'test-key' })],
    [good, async () => ({ ok: true, json: async () => ORS_OK })],
  ];
  for (const [q, f] of cases) {
    if (f) globalThis.fetch = f;
    const r = await call(q);
    assert.ok(!JSON.stringify(r.body).includes('test-key'));
  }
});

test('more than 20 requests per minute per IP -> 429', async () => {
  let last;
  for (let i = 0; i < 21; i++) last = await call({});
  assert.equal(last.statusCode, 429);
  assert.deepEqual(last.body, { error: 'rate_limited' });
});

// OSRM backup: ORS is mocked to fail (heigit.org), OSRM to succeed (routing.openstreetmap.de).
const OSRM_OK = {
  code: 'Ok',
  routes: [{
    distance: 1500,
    duration: 240,
    geometry: { coordinates: [[121.1, 14.2], [121.2, 14.3]] },
    legs: [{
      steps: [
        { distance: 1000, name: 'Main St', maneuver: { type: 'depart' } },
        { distance: 500, name: 'Side St', maneuver: { type: 'turn', modifier: 'left' } },
        { distance: 0, name: '', maneuver: { type: 'arrive' } },
      ],
    }],
  }],
};

function mockFetch(osrm) {
  const sent = [];
  globalThis.fetch = async (url, opts) => {
    sent.push({ url, opts });
    if (url.includes('heigit.org')) return { ok: false, status: 500, json: async () => ({}) };
    return osrm;
  };
  return sent;
}

test('ORS fails -> OSRM backup answers 200 in the documented shape', async () => {
  const sent = mockFetch({ ok: true, status: 200, json: async () => OSRM_OK });
  const r = await call(good);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, {
    mode: 'driving',
    distance: 1500,
    duration: 240,
    path: [[14.2, 121.1], [14.3, 121.2]],
    steps: [
      { text: 'Head out on Main St', distance: 1000 },
      { text: 'Turn left onto Side St', distance: 500 },
      { text: 'Arrive at your destination', distance: 0 },
    ],
  });
  const osrmCall = sent.find(s => s.url.includes('routing.openstreetmap.de'));
  assert.ok(osrmCall.url.includes('/routed-car/route/v1/driving/121.1,14.2;121.2,14.3'));
  assert.ok(osrmCall.opts.headers['User-Agent']);
});

test('walking with ORS failing -> OSRM foot profile', async () => {
  const sent = mockFetch({ ok: true, status: 200, json: async () => OSRM_OK });
  const r = await call({ ...good, mode: 'walking' });
  assert.equal(r.statusCode, 200);
  const osrmCall = sent.find(s => s.url.includes('routing.openstreetmap.de'));
  assert.ok(osrmCall.url.includes('/routed-foot/'));
});

test('ORS and OSRM both fail -> 502 route_unavailable', async () => {
  mockFetch({ ok: true, status: 200, json: async () => ({ code: 'NoRoute' }) });
  const r = await call(good);
  assert.equal(r.statusCode, 502);
  assert.deepEqual(r.body, { error: 'route_unavailable' });
});
