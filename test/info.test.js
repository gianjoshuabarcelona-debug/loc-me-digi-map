'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { handleInfo, sameThing, _reset } = require('../routes/info');

const realFetch = globalThis.fetch;
const res = () => ({ statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (q, ip = '1.1.1.1') => ({ ip, query: q });
const ok = body => ({ ok: true, json: async () => body });

const commons = { query: { pages: { 1: { title: 'File:Church.jpg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/x/480px-Church.jpg', descriptionshorturl: 'https://commons.wikimedia.org/wiki/File:Church.jpg', extmetadata: { Artist: { value: '<a href="#">Juan</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] }, 2: { title: 'File:Map.svg', imageinfo: [{ thumburl: 'https://upload.wikimedia.org/y.png' }] }, 3: { title: 'File:Evil.jpg', imageinfo: [{ thumburl: 'https://evil.example/z.jpg' }] } } } };

function mock({ geo = [], wikiSummary = { type: 'standard', extract: 'A church.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/X' } } }, photos = commons } = {}) {
  globalThis.fetch = async url => {
    const u = String(url);
    if (u.includes('commons.wikimedia.org')) return ok(photos);
    if (u.includes('list=geosearch')) return ok({ query: { geosearch: geo } });
    if (u.includes('/page/summary/')) return ok(wikiSummary);
    throw new Error('unexpected ' + u);
  };
}

beforeEach(() => _reset());
afterEach(() => { globalThis.fetch = realFetch; });

test('sameThing accepts the same place and rejects the town for a shop in it', () => {
  assert.equal(sameThing('St. Vincent Ferrer Parish Church', 'Vincent Ferrer Parish Church (San Vicente)'), true);
  assert.equal(sameThing('San Vicente Public Market', 'San Vicente, Camarines Norte'), false);
});

test('returns description and credited photos; keeps only real image files from Wikimedia', async () => {
  mock({ geo: [{ title: 'Vincent Ferrer Parish Church' }] });
  const r = res(); await handleInfo(req({ name: 'Vincent Ferrer Parish Church', lat: '14.106', lng: '122.873' }), r);
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.description, 'A church.');
  assert.deepEqual(r.body.photos, [{ src: 'https://upload.wikimedia.org/x/480px-Church.jpg', credit: 'Juan', license: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Church.jpg' }]);
});

test('a non-matching article is ignored but photos still come back', async () => {
  mock({ geo: [{ title: 'San Vicente, Camarines Norte' }] });
  const r = res(); await handleInfo(req({ name: 'San Vicente Public Market', lat: '14.104', lng: '122.871' }), r);
  assert.equal(r.body.description, null);
  assert.equal(r.body.photos.length, 1);
});

test('an OSM wikipedia tag picks the article directly', async () => {
  mock();
  const r = res(); await handleInfo(req({ name: 'Anything', lat: '1', lng: '2', wikipedia: 'en:Some Place' }), r);
  assert.equal(r.body.description, 'A church.');
});

test('both sources down -> 502; bad input -> 400', async () => {
  globalThis.fetch = async () => { throw new Error('down'); };
  const a = res(); await handleInfo(req({ name: 'X', lat: '1', lng: '2' }), a);
  assert.equal(a.statusCode, 502);
  const b = res(); await handleInfo(req({ name: '', lat: '1', lng: '2' }), b);
  assert.equal(b.statusCode, 400);
  const c = res(); await handleInfo(req({ name: 'X', lat: '999', lng: '2' }), c);
  assert.equal(c.statusCode, 400);
});
