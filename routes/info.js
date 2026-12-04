'use strict';
// Description and photos for a place, from Wikipedia and Wikimedia Commons (free licences, credited in the app).
const UA = 'LocMeDigiMap/1.0 (student project)';
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const RATE_MAX = 30;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_PHOTOS = 6;
const PHOTO_RADIUS_M = 100; // shortcut: geotagged photos near the spot may show a neighbour, not only the place; label says "near"
const STOP = new Set(['the', 'of', 'de', 'san', 'sta', 'santa', 'ng', 'ni', 'and', 'at']);

const cache = new Map();
const hits = new Map();

// shortcut: fixed-window counter in memory, crude reset at 10k IPs; upgrade to a shared store if run on several instances
function overLimit(ip, now) {
  if (hits.size > 10000) hits.clear();
  let e = hits.get(ip);
  if (!e || now - e.start >= RATE_WINDOW_MS) hits.set(ip, (e = { start: now, n: 0 }));
  return ++e.n > RATE_MAX;
}

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return r.json();
}

const api = (host, params) => `https://${host}/w/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
const tokens = s => String(s).toLowerCase().replace(/\(.*?\)/g, ' ').split(/[^a-z0-9]+/).filter(t => t.length > 2 && !STOP.has(t));

// An article counts only when one side's words are all inside the other: "San Vicente, Camarines Norte" must not describe "San Vicente Public Market".
function sameThing(name, title) {
  const a = tokens(name), b = tokens(title);
  if (!a.length || !b.length) return false;
  return a.every(t => b.includes(t)) || b.every(t => a.includes(t));
}

async function summary(host, title) {
  const s = await getJson(`https://${host}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  if (s.type === 'disambiguation' || !s.extract) return null;
  return { extract: s.extract, url: s.content_urls?.desktop?.page || null, thumb: s.thumbnail?.source || null };
}

async function findArticle(name, lat, lng, tag) {
  const m = /^([a-z]{2,10}(?:-[a-z]+)?):(.{1,100})$/.exec(tag || '');
  if (m) return summary(`${m[1]}.wikipedia.org`, m[2]); // OSM says which article it is: trust it
  const g = await getJson(api('en.wikipedia.org', { action: 'query', list: 'geosearch', gscoord: `${lat}|${lng}`, gsradius: '600', gslimit: '5' }));
  const hit = (g.query?.geosearch || []).find(r => sameThing(name, r.title));
  return hit ? summary('en.wikipedia.org', hit.title) : null;
}

const plain = html => String(html || '').replace(/<[^>]*>/g, '').trim();

async function findPhotos(lat, lng) {
  const j = await getJson(api('commons.wikimedia.org', {
    action: 'query', generator: 'geosearch', ggscoord: `${lat}|${lng}`, ggsradius: String(PHOTO_RADIUS_M), ggslimit: '12', ggsnamespace: '6',
    prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '480',
  }));
  return Object.values(j.query?.pages || {})
    .filter(p => /\.(jpe?g|png|webp)$/i.test(p.title || ''))
    .map(p => {
      const ii = p.imageinfo?.[0];
      const src = ii?.thumburl || ii?.url;
      if (!src || !src.startsWith('https://upload.wikimedia.org/')) return null;
      return { src, credit: plain(ii.extmetadata?.Artist?.value) || 'Wikimedia Commons', license: plain(ii.extmetadata?.LicenseShortName?.value), page: ii.descriptionshorturl || ii.descriptionurl || null };
    })
    .filter(Boolean)
    .slice(0, MAX_PHOTOS);
}

async function handleInfo(req, res) {
  const now = Date.now();
  if (overLimit(req.ip, now)) return res.status(429).json({ error: 'rate_limited' });
  const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const tag = typeof req.query.wikipedia === 'string' ? req.query.wikipedia.slice(0, 120) : '';
  if (!name || name.length > 100 || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'bad_request' });
  }
  const key = `${name.toLowerCase()}|${lat.toFixed(4)}|${lng.toFixed(4)}|${tag}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return res.json(hit.body);

  const [a, p] = await Promise.allSettled([findArticle(name, lat, lng, tag), findPhotos(lat, lng)]);
  if (a.status === 'rejected' && p.status === 'rejected') {
    console.warn('Place info lookup failed:', a.reason?.message, '|', p.reason?.message);
    return res.status(502).json({ error: 'info_unavailable' });
  }
  const art = a.status === 'fulfilled' ? a.value : null;
  const photos = p.status === 'fulfilled' ? p.value : [];
  if (art?.thumb) photos.unshift({ src: art.thumb, credit: 'Wikipedia', license: '', page: art.url });
  const body = { description: art?.extract || null, source: art ? { name: 'Wikipedia', url: art.url } : null, photos: photos.slice(0, MAX_PHOTOS) };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { body, at: now });
  res.json(body);
}

function _reset() { cache.clear(); hits.clear(); }

module.exports = { handleInfo, sameThing, _reset };
