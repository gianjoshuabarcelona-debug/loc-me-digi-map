import { $, $$ } from './utils.js';
import { DESTINATIONS, EXTRAS, BARANGAYS, styleFor, addPick, searchMap, loadInfo } from './data.js';
import { isFav, toggleFav } from './favorites.js';
import { focusDest, distanceText, showRoute, clearRoute, drawRoute, getYou, locateYou, showPick, highlightBarangay, cancelPendingMapTap, clearPick, setSearchMatches } from './map.js';
import { fetchRoute, formatDistance, formatDuration, googleMapsUrl } from './route.js';

let current = null;
let currentMode = 'driving';
let routeSeq = 0;          // bumped on every new request and whenever we leave the directions view
let activeView = 'map';
let startNote = '';        // shown above the route when we start from the town center
let startLocate = null;    // locateYou() promise, made once per page load

// Sub-views keep a bottom-nav tab highlighted.
const NAV_FOR = { details: 'explore', directions: 'map' };

export function show(name) {
  cancelPendingMapTap();
  if (name !== 'explore') setSearchMatches();
  activeView = name;
  $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === name));
  const nav = NAV_FOR[name] || name;
  $$('#bottomNav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.screen === nav));
  if (name !== 'directions') { routeSeq++; clearRoute(); }
  if (name === 'favorites') renderFavs();
  if (name === 'explore') renderList($('#destSearch').value);
}

function item(d) {
  const st = styleFor(d.tag);
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.className = 'dest-item';

  const thumb = document.createElement('span');
  thumb.className = 'thumb';
  thumb.style.background = st.bg;
  thumb.textContent = st.icon;

  const text = document.createElement('span');
  const name = document.createElement('b');
  name.textContent = d.name;
  const meta = document.createElement('small');
  const barangays = Array.isArray(d.barangays) && d.barangays.length
    ? d.barangays.join(' / ')
    : '';
  meta.textContent = [d.tag, barangays, distanceText(d.id)].filter(Boolean).join(' · ');
  text.append(name, meta);

  b.append(thumb, text);
  b.addEventListener('click', () => (String(d.id).startsWith('pick-') ? pickPlace(d) : openDetails(d.id)));
  li.appendChild(b);
  return li;
}

function fill(listSel, emptySel, items) {
  const list = $(listSel);
  list.replaceChildren(...items.map(item));
  $(emptySel).hidden = items.length > 0;
}

// Search that forgives typos and "1"/"I": "pobalcion district 1" still finds Barangay Poblacion District I.
const norm = s => s.toLowerCase().replace(/\bbarangay\b/g, '').replace(/\bii\b/g, '2').replace(/\bi\b/g, '1').replace(/[^a-z0-9]+/g, ' ').trim();
function lev(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
function matches(d, term) {
  const location = Array.isArray(d.barangays) ? d.barangays.join(' ') : '';
  const words = norm(`${d.name} ${d.tag} ${location} ${d.desc || ''}`).split(' ');
  if (!norm(term)) return !term.trim() || d.tag === 'Barangay';
  if (norm(d.name).replace(/ /g, '').includes(norm(term).replace(/ /g, ''))) return true; // "manogob" finds Man-Ogob
  return norm(term).split(' ').filter(Boolean).every(t => words.some(w => w.includes(t) || (t.length >= 4 && lev(t, w) <= (t.length >= 7 ? 2 : 1))));
}

function renderGroupedList(items) {
  const groups = new Map();
  for (const d of items) {
    const groupName = d.tag === 'Barangay'
      ? d.name.replace(/^Barangay\s+/i, '')
      : d.barangays?.[0] || 'Barangay not confirmed';
    if (!groups.has(groupName)) groups.set(groupName, { barangay: null, places: [] });
    const group = groups.get(groupName);
    if (d.tag === 'Barangay') group.barangay = d;
    else group.places.push(d);
  }

  const orderedGroups = [...groups].sort(([a], [b]) => {
    return a.localeCompare(b);
  });
  const children = [];
  for (const [groupName, group] of orderedGroups) {
    const heading = document.createElement('li');
    heading.className = 'dest-group-heading';
    const title = document.createElement('h3');
    title.textContent = groupName;
    heading.append(title);
    const barangay = group.barangay || BARANGAYS.find(b => norm(b.name) === norm(groupName));
    children.push(heading);
    if (barangay) children.push(item(barangay));
    children.push(...group.places.map(item));
  }

  $('#destList').replaceChildren(...children);
  $('#destEmpty').hidden = items.length > 0;
}

function renderList(q = '') {
  const term = q.trim().toLowerCase();
  const more = $('#destMore');
  more.hidden = term.length < 3;
  more.textContent = `Search the map for \u201c${q.trim()}\u201d`;
  $('#searchNote').hidden = true;
  $('#voiceStatus').hidden = true;
  const items = [...DESTINATIONS, ...BARANGAYS].filter(d => matches(d, term));
  setSearchMatches(term ? items.filter(d => d.tag !== 'Barangay').map(d => d.id) : []);
  renderGroupedList(items);
}

function voiceQuery(text) {
  return text.trim()
    .replace(/^(?:please\s+)?(?:find|search for|show me|look for|where is|take me to)\s+/i, '')
    .replace(/^(?:a|an|the)\s+/i, '')
    .replace(/[?.!,]+$/, '')
    .trim();
}

function initVoiceSearch() {
  const button = $('#voiceSearch');
  const input = $('#destSearch');
  const status = $('#voiceStatus');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    button.hidden = true;
    return;
  }

  const recognition = new Recognition();
  recognition.lang = navigator.language || 'en-US';
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  let heardSpeech = false;
  let errorMessage = '';

  const setStatus = message => {
    status.textContent = message;
    status.hidden = !message;
  };
  const setListening = listening => {
    button.classList.toggle('is-listening', listening);
    button.setAttribute('aria-pressed', String(listening));
    button.setAttribute('aria-label', listening ? 'Stop voice search' : 'Search by voice');
    button.title = listening ? 'Stop voice search' : 'Search by voice';
  };

  recognition.addEventListener('start', () => {
    heardSpeech = false;
    errorMessage = '';
    setListening(true);
    setStatus('Listening… Your browser may process voice recognition online.');
  });
  recognition.addEventListener('result', event => {
    const transcript = event.results[0][0].transcript;
    const query = voiceQuery(transcript);
    heardSpeech = true;
    if (!query) {
      setStatus('No place name heard. Try again or type your search.');
      return;
    }

    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (query.length >= 3 && !$('#destEmpty').hidden) {
      setStatus(`No saved places matched. Searching the map for “${query}”…`);
      $('#destMore').click();
    } else {
      setStatus(`Showing saved-place matches for “${query}”.`);
    }
  });
  recognition.addEventListener('error', event => {
    const messages = {
      'not-allowed': 'Microphone access was denied. Allow access or type your search.',
      'service-not-allowed': 'Voice recognition is unavailable. Try typing your search.',
      'no-speech': 'No speech detected. Try again or type your search.',
      'audio-capture': 'No microphone was found. Connect a microphone or type your search.',
      network: 'Voice recognition needs a network connection. Try typing your search.'
    };
    errorMessage = messages[event.error] || 'Voice search failed. Try again or type your search.';
    setStatus(errorMessage);
  });
  recognition.addEventListener('end', () => {
    setListening(false);
    if (!heardSpeech && !errorMessage) setStatus('No speech detected. Try again or type your search.');
  });

  button.addEventListener('click', () => {
    if (button.getAttribute('aria-pressed') === 'true') {
      recognition.stop();
      return;
    }
    setStatus('');
    try {
      recognition.start();
    } catch (error) {
      setStatus(error.name === 'InvalidStateError'
        ? 'Voice search is already active.'
        : 'Could not start voice search. Check microphone access or type your search.');
    }
  });
}

function renderFavs() {
  fill('#favList', '#favEmpty', DESTINATIONS.filter(d => isFav(d.id)));
}

function updateFavBtn() {
  const btn = $('#dFav');
  const saved = isFav(current.id);
  btn.classList.toggle('saved', saved);
  btn.textContent = saved ? '♥ Saved' : '♡ Save';
}

// A place picked from the map or from search: mark it, then open it like any destination.
export function pickPlace(d) {
  addPick(d);
  showPick(d);
  openDetails(d.id);
}

let infoSeq = 0; // ignore a slow answer for a place the visitor already left

export function dismissDetails() {
  if (activeView !== 'details') return;
  infoSeq++;
  current = null;
  show('map');
  highlightBarangay(null);
  clearPick();
}

export function isDetailsOpen() {
  return activeView === 'details';
}

function link(text, href) {
  const a = document.createElement('a');
  a.textContent = text;
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

async function showInfo(d) {
  const seq = ++infoSeq;
  const note = $('#dInfo'), wiki = $('#dWiki'), photos = $('#dPhotos');
  photos.replaceChildren();
  wiki.hidden = true;
  note.hidden = true;
  if (d.tag === 'Barangay') { // photos come from our own list (data/barangays.json), not Wikipedia
    photos.replaceChildren(...d.photos.map(ph => {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = ph.src; img.alt = `Photo of ${d.name}`; img.loading = 'lazy';
      img.addEventListener('error', () => fig.remove());
      const cap = document.createElement('figcaption');
      cap.textContent = ph.credit || '';
      fig.append(img, cap);
      return fig;
    }));
    return;
  }
  try {
    const info = await loadInfo(d);
    if (seq !== infoSeq) return;
    if (info.description) {
      wiki.replaceChildren(info.description, ' ', ...(info.source?.url ? [link('Wikipedia', info.source.url)] : []));
      wiki.hidden = false;
    }
    photos.replaceChildren(...info.photos.map(ph => {
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = ph.src;
      img.alt = `Photo near ${d.name}`;
      img.loading = 'lazy';
      img.addEventListener('error', () => fig.remove());
      const cap = document.createElement('figcaption');
      cap.textContent = [ph.credit, ph.license].filter(Boolean).join(' \u00b7 ');
      fig.append(ph.page ? link('', ph.page) : '', cap);
      if (ph.page) fig.firstChild.append(img); else fig.prepend(img);
      return fig;
    }));
    if (info.photos.length || info.description) {
      note.textContent = 'Photos taken near this place, from Wikimedia Commons and Wikipedia. Tap a photo for its author and licence.';
      note.hidden = false;
    }
  } catch {
    if (seq !== infoSeq) return;
    note.textContent = "Couldn't load photos right now.";
    note.hidden = false;
  }
}

export function openDetails(id) {
  cancelPendingMapTap();
  const d = DESTINATIONS.find(x => x.id === id) || EXTRAS.find(x => x.id === id) || BARANGAYS.find(x => x.id === id);
  if (!d) return;
  current = d;
  const st = styleFor(d.tag);
  $('#dImg').style.background = st.bg;
  $('#dImg').textContent = st.icon;
  $('#dTag').textContent = d.tag;
  $('#dName').textContent = d.name;
  $('#dDesc').textContent = d.desc || 'Place data from OpenStreetMap. More details coming soon.';
  $('#dFav').hidden = !DESTINATIONS.includes(d); // only our own places can be saved
  $('#dDist').textContent = distanceText(d.id) + ' away';
  $('#rName').textContent = d.name;
  updateFavBtn();
  show('details');
  highlightBarangay(d.tag === 'Barangay' ? d.id : null);
  focusDest(d.id);
  showInfo(d);
}

function setNote(text) {
  const n = $('#rNote');
  n.textContent = text;
  n.hidden = !text;
}

function paintModes() {
  $$('#modeSwitch .mode-btn[data-mode]').forEach(b => {
    const on = b.dataset.mode === currentMode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

function stepItem(step) {
  const li = document.createElement('li');
  const dist = document.createElement('small');
  dist.textContent = formatDistance(step.distance);
  li.append(step.text, ' ', dist);
  return li;
}

async function loadRoute() {
  const seq = ++routeSeq;
  const dest = current;
  const from = getYou();
  $('#rDist').textContent = '...';
  $('#rTime').textContent = '...';
  $('#rSteps').replaceChildren();
  $('#rGoogle').hidden = true;
  setNote(startNote);
  try {
    const data = await fetchRoute(from, dest, currentMode);
    if (seq !== routeSeq) return;
    const hasApproximateAccess = drawRoute(data.path, { destination: dest });
    $('#rDist').textContent = formatDistance(data.distance);
    $('#rTime').textContent = formatDuration(data.duration);
    $('#rSteps').replaceChildren(...data.steps.map(stepItem));
    if (hasApproximateAccess) {
      setNote([startNote, 'Dashed segment approximates off-road access to the destination pin; it is not a mapped trail. Confirm access locally.'].filter(Boolean).join(' '));
    }
  } catch {
    if (seq !== routeSeq) return;
    showRoute(dest.id);
    $('#rDist').textContent = `${distanceText(dest.id)} (straight line)`;
    $('#rTime').textContent = '';
    const routeNote = 'No route is available; the dashed line is a straight-line estimate, not a mapped trail. Confirm access locally.';
    setNote([startNote, routeNote].filter(Boolean).join(' '));
    const g = $('#rGoogle');
    g.href = googleMapsUrl(from, dest, currentMode);
    g.hidden = false;
  }
}

async function openDirections() {
  if (!current) return;
  show('directions');
  $('#rName').textContent = current.name;
  paintModes();
  if (!startLocate) setNote('Allow location to start from where you are.');
  const start = await (startLocate ??= locateYou());
  startNote = start.fallback ? 'Using the San Vicente town center as your start.' : '';
  if (activeView !== 'directions') return; // the user left while we were locating
  loadRoute();
}

export function initPreview() {
  initVoiceSearch();
  $('#dFav').addEventListener('click', () => {
    if (!current) return;
    toggleFav(current.id);
    updateFavBtn();
  });
  $('#destSearch').addEventListener('input', e => renderList(e.target.value));
  $('#destMore').addEventListener('click', async () => {
    const q = $('#destSearch').value.trim();
    const note = $('#searchNote');
    if (q.length < 3) return;
    setSearchMatches();
    $('#destMore').disabled = true;
    $('#destMore').textContent = 'Searching\u2026';
    note.textContent = 'Searching the map\u2026';
    note.hidden = false;
    try {
      const results = await searchMap(q);
      fill('#destList', '#destEmpty', results);
      $('#destEmpty').hidden = true;
      note.textContent = results.length ? 'Results from OpenStreetMap' : 'No place found for that search.';
    } catch {
      note.textContent = 'Search is unavailable right now. Try again.';
    } finally {
      note.hidden = false;
      $('#destMore').disabled = false;
      $('#destMore').textContent = `Search the map for \u201c${q}\u201d`;
      $('#voiceStatus').hidden = true;
    }
  });

  $$('[data-go]').forEach(el => {
    // role="button" divs (the map search bar) need Enter/Space; real buttons already get it
    if (el.tagName !== 'BUTTON') el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
    });
    el.addEventListener('click', () => {
      const go = el.dataset.go;
      if (go === 'directions') openDirections();
      else if (go === 'explore') { show('explore'); $('#destSearch').focus(); }
      else show(go);
    });
  });

  $$('#modeSwitch .mode-btn[data-mode]').forEach(b => b.addEventListener('click', () => {
    currentMode = b.dataset.mode;
    paintModes();
    loadRoute();
  }));

  $$('#bottomNav [data-screen]').forEach(b => b.addEventListener('click', () => show(b.dataset.screen)));

  show('map');
}
