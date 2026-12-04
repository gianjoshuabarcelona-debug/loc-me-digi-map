// Leaflet map wrapper. Uses the global `L` (loaded by a classic <script> before the module).
import { TILE_URL, ATTRIBUTION, CENTER, WIDE_ZOOM, CLOSE_ZOOM, YOU, DESTINATIONS, EXTRAS, BARANGAYS, styleFor } from './data.js';
import { formatDistance } from './route.js';

const LOCATE_MAX_M = 50000; // a GPS fix farther than this from the town is not "you"
let map = null;
let route = null;
let youMarker = null;
let pendingMapTap = null;
const destinationMarkers = new Map();
let activeDestinationId = null;
let searchMatchIds = new Set();

const destById = id => DESTINATIONS.find(d => d.id === id) || EXTRAS.find(d => d.id === id) || BARANGAYS.find(d => d.id === id);
let extraLayer = null;
const MAP_DOUBLE_TAP_MS = 350;

function setActiveDestination(id) {
  activeDestinationId = destinationMarkers.has(id) ? id : null;
  for (const [markerId, marker] of destinationMarkers) {
    marker.getElement()?.classList.toggle('map-pin--active', markerId === activeDestinationId);
  }
}

export function setSearchMatches(ids = []) {
  searchMatchIds = new Set(ids);
  for (const [markerId, marker] of destinationMarkers) {
    marker.getElement()?.classList.toggle('map-pin--search-match', searchMatchIds.has(markerId));
  }
}

export function cancelPendingMapTap() {
  if (pendingMapTap !== null) clearTimeout(pendingMapTap);
  pendingMapTap = null;
}

// Round badge with the place-type emoji (same icons as the Explore list).
const pinIcon = (tag, cls = '', size = 34) => L.divIcon({
  className: `map-pin ${cls}`.trim(),
  html: `<span style="background:${styleFor(tag).bg};width:${size}px;height:${size}px;font-size:${Math.round(size / 2)}px">${styleFor(tag).icon}</span>`,
  iconSize: [size, size], iconAnchor: [size / 2, size / 2]
});

export function getYou() {
  return { lat: YOU.lat, lng: YOU.lng };
}

export function setYou(lat, lng) {
  YOU.lat = lat;
  YOU.lng = lng;
  youMarker?.setLatLng([lat, lng]);
}

// Never rejects. Falls back to the town center when location is missing, denied, slow or far away.
export function locateYou() {
  return new Promise(resolve => {
    let done = false;
    const settle = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const fallback = () => settle({ ...getYou(), fallback: true });
    // Backstop: a permission prompt can hang past the geolocation timeout.
    const timer = setTimeout(fallback, 9000);
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude: lat, longitude: lng } }) => {
        if (done) return;
        if (L.latLng(lat, lng).distanceTo(CENTER) > LOCATE_MAX_M) return fallback();
        setYou(lat, lng);
        settle({ lat, lng, fallback: false });
      },
      fallback,
      { enableHighAccuracy: false, timeout: 8000 }
    );
  });
}

export function initMap({ onSelect, onPick, isDetailsOpen, onDismissDetails } = {}) {
  const el = document.getElementById('map');
  if (map || !el) return;

  map = L.map(el, { zoomControl: false }).setView(CENTER, WIDE_ZOOM);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);

  map.on('click', e => {
    if (!isDetailsOpen?.()) {
      setActiveDestination(null);
      onPick?.(e.latlng.lat, e.latlng.lng);
      return;
    }

    if (pendingMapTap !== null) {
      cancelPendingMapTap();
      setActiveDestination(null);
      map.doubleClickZoom.disable();
      setTimeout(() => map.doubleClickZoom.enable(), MAP_DOUBLE_TAP_MS);
      onDismissDetails?.();
      return;
    }

    const { lat, lng } = e.latlng;
    pendingMapTap = setTimeout(() => {
      pendingMapTap = null;
      if (isDetailsOpen()) {
        setActiveDestination(null);
        onPick?.(lat, lng);
      }
    }, MAP_DOUBLE_TAP_MS);
  });

  youMarker = L.marker([YOU.lat, YOU.lng], {
    icon: L.divIcon({ className: 'map-you', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
    interactive: false,
    keyboard: false
  }).addTo(map);

  for (const d of DESTINATIONS) {
    const marker = L.marker([d.lat, d.lng], {
      icon: pinIcon(d.tag),
      title: d.name
    })
      .bindTooltip(d.name, { direction: 'top', offset: [0, -18], className: 'pin-label' })
      .on('click', () => {
        setActiveDestination(d.id);
        onSelect?.(d.id);
      });
    destinationMarkers.set(d.id, marker);
    marker.addTo(map);
    marker.getElement()?.classList.toggle('map-pin--search-match', searchMatchIds.has(d.id));
  }

  // Zoomed out: small dots. Zoomed in: full icons.
  const far = () => {
    el.classList.toggle('is-far', map.getZoom() < ICON_MIN_ZOOM);
    el.classList.toggle('is-out', map.getZoom() < 13); // barangay names need room
  };
  map.on('zoomend', () => { far(); syncExtras(); setActiveDestination(activeDestinationId); });
  far();

  // Keep tiles in sync when the phone expands or shrinks.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => map.invalidateSize({ animate: false })).observe(el);
  }
}

// Other OpenStreetMap places in town: smaller badges with the same type icons, shown once zoomed in (ICON_MIN_ZOOM).
const ICON_MIN_ZOOM = 16;
let extraGroup = null;

function syncExtras() {
  if (!map || !extraGroup) return;
  const on = map.getZoom() >= ICON_MIN_ZOOM;
  if (on && !map.hasLayer(extraGroup)) extraGroup.addTo(map);
  if (!on) extraGroup.remove();
}

export function showExtras(onSelect) {
  extraGroup?.remove();
  if (!map) return;
  extraGroup = L.layerGroup(EXTRAS.filter(p => !String(p.id).startsWith('pick-')).map(p =>
    L.marker([p.lat, p.lng], { icon: pinIcon(p.tag, 'map-pin--extra', 26), zIndexOffset: -100, title: p.name })
      .bindTooltip(p.name, { direction: 'top', offset: [0, -14], className: 'pin-label' })
      .on('click', () => onSelect?.(p.id))));
  syncExtras();
}

// Marker for a place the visitor picked (map click or search result).
let pickMarker = null;
export function showPick(d) {
  setActiveDestination(null);
  clearPick();
  if (!map) return;
  pickMarker = L.marker([d.lat, d.lng], {
    icon: pinIcon(d.tag, 'map-pin--pick'),
    title: d.name,
    keyboard: false
  }).addTo(map);
}

export function clearPick() {
  pickMarker?.remove();
  pickMarker = null;
}

// The municipality outline appears while its label is hovered or stays visible after tapping it.
let municipalityOutline = null;
let municipalityBorder = null;
let municipalityLabel = null;
let municipalityPinned = false;

function setMunicipalityBoundary(visible) {
  const opacity = visible ? 1 : 0;
  municipalityOutline?.setStyle({ opacity });
  municipalityBorder?.setStyle({ opacity });
}

export function drawBoundary(geometry) {
  if (!map || !geometry) return;
  municipalityOutline?.remove();
  municipalityBorder?.remove();
  municipalityLabel?.remove();
  municipalityPinned = false;

  municipalityOutline = L.geoJSON(geometry, {
    interactive: false,
    style: { color: '#fff', weight: 7, opacity: 0, fill: false },
  }).addTo(map);
  municipalityBorder = L.geoJSON(geometry, {
    interactive: false,
    style: { color: '#e33b36', weight: 4, opacity: 0, dashArray: '7 5', lineCap: 'round', fill: false },
  }).addTo(map);

  municipalityOutline.bringToFront();
  municipalityBorder.bringToFront();
  municipalityLabel = L.marker(CENTER, {
    icon: L.divIcon({ className: 'brgy-label municipality-label', html: '<span>San Vicente</span>', iconSize: [1, 1], iconAnchor: [0, 0] }),
    zIndexOffset: 1000,
    title: 'Show or hide the San Vicente boundary',
  })
    .on('mouseover focus', () => setMunicipalityBoundary(true))
    .on('mouseout blur', () => { if (!municipalityPinned) setMunicipalityBoundary(false); })
    .on('click', () => {
      municipalityPinned = !municipalityPinned;
      setMunicipalityBoundary(municipalityPinned);
      if (municipalityPinned) {
        map.fitBounds(municipalityBorder.getBounds(), { padding: [40, 40], maxZoom: 13 });
      }
    })
    .addTo(map);
}

// Barangay borders appear only after selecting a barangay name or search result.
const BRGY_HIDDEN = { weight: 0, opacity: 0, fillOpacity: 0 };
const BRGY_SHOWN = { color: '#0a5a40', weight: 3, opacity: 1, fillColor: '#d99a00', fillOpacity: 0.2 };
const brgyLayers = new Map(); // barangay id -> Leaflet layer
const brgyLabels = new Map();
let brgyActive = null;
const brgyId = name => `brgy-${name.toLowerCase().replace(/\W+/g, '-')}`;

function syncBarangayLabels() {
  for (const [id, marker] of brgyLabels) {
    const el = marker.getElement();
    if (!el) continue;
    el.classList.toggle('brgy-label--active', id === brgyActive);
    el.classList.toggle('brgy-label--inactive', Boolean(brgyActive) && id !== brgyActive);
  }
}

export function highlightBarangay(id) {
  if (brgyActive && brgyActive !== id) brgyLayers.get(brgyActive)?.setStyle(BRGY_HIDDEN);
  brgyActive = brgyLayers.has(id) ? id : null;
  if (brgyActive) brgyLayers.get(brgyActive).setStyle(BRGY_SHOWN).bringToFront();
  syncBarangayLabels();
}

export function drawBarangays(fc, onSelect) {
  if (!map || !fc) return;
  L.geoJSON(fc, {
    interactive: false,
    style: { color: '#0a5a40', ...BRGY_HIDDEN, fillColor: '#d99a00' },
    onEachFeature: (f, l) => {
      const id = brgyId(f.properties.name);
      brgyLayers.set(id, l);
    },
  }).addTo(map).bringToBack();
  for (const b of BARANGAYS) {
    const marker = L.marker([b.lat, b.lng], {
      icon: L.divIcon({ className: 'brgy-label', html: `<span>${b.name.replace('Barangay ', '')}</span>`, iconSize: [1, 1], iconAnchor: [0, 0] }),
      zIndexOffset: 1000,
      title: b.name,
    })
      .on('click', () => onSelect?.(b.id))
      .addTo(map);
    brgyLabels.set(b.id, marker);
  }
  syncBarangayLabels();
}

export function flyIn() {
  if (!map) return;
  // Fit "you" and every pin so nothing starts off-screen, on any screen size.
  const points = [[YOU.lat, YOU.lng], ...DESTINATIONS.map(d => [d.lat, d.lng])];
  map.flyToBounds(points, { padding: [90, 90], maxZoom: CLOSE_ZOOM, duration: 1.8 });
}

export function flyOut() {
  setActiveDestination(null);
  clearRoute();
  highlightBarangay(null);
  clearPick();
  if (!map) return;
  map.flyTo(CENTER, WIDE_ZOOM, { duration: 1.2 });
}

export function focusDest(id) {
  if (!map) return;
  const boundary = brgyLayers.get(id);
  if (boundary) {
    setActiveDestination(null);
    fitLayer(boundary, CLOSE_ZOOM);
    return;
  }
  const d = destById(id);
  if (!d) return;
  setActiveDestination(id);
  map.panTo([d.lat, d.lng], { animate: true });
}

export function distanceText(id) {
  const d = destById(id);
  if (!d) return '';
  // Same Haversine distance as map.distance(), but works before initMap.
  return formatDistance(L.latLng(YOU.lat, YOU.lng).distanceTo([d.lat, d.lng]));
}

// Keep the route clear of the details panel (left panel on wide screens, bottom sheet on phones).
function fitLayer(layer, maxZoom) {
  const wide = window.innerWidth >= 760;
  const options = wide
    ? { paddingTopLeft: [420, 60], paddingBottomRight: [60, 100] }
    : { paddingTopLeft: [40, 80], paddingBottomRight: [40, Math.round(window.innerHeight * 0.5) + 20] };
  if (maxZoom) options.maxZoom = maxZoom;
  map.fitBounds(layer.getBounds(), options);
}

// Routed path is [[lat,lng], ...]. Walking routes may need an approximate last-mile connector.
export function drawRoute(path, { destination } = {}) {
  clearRoute();
  if (!map || !path || path.length < 2) return false;
  const layers = [
    L.polyline(path, { color: '#0b78b5', weight: 5, opacity: 0.9 })
  ];
  let hasApproximateAccess = false;
  if (destination) {
    const roadEnd = path[path.length - 1];
    const place = [destination.lat, destination.lng];
    if (L.latLng(roadEnd).distanceTo(L.latLng(place)) > 30) {
      layers.push(L.polyline([roadEnd, place], {
        color: '#d9480f', weight: 4, opacity: 0.95, dashArray: '3 8', lineCap: 'round'
      }));
      hasApproximateAccess = true;
    }
  }
  route = L.featureGroup(layers).addTo(map);
  fitLayer(route);
  return hasApproximateAccess;
}

// Dashed straight line, used when no road route is available.
export function showRoute(id) {
  clearRoute();
  const d = destById(id);
  if (!map || !d) return;
  route = L.polyline([[YOU.lat, YOU.lng], [d.lat, d.lng]], {
    color: '#d9480f', weight: 4, dashArray: '2 10', lineCap: 'round'
  }).addTo(map);
  fitLayer(route);
}

export function clearRoute() {
  if (route) {
    route.remove();
    route = null;
  }
}
