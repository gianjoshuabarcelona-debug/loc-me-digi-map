// Road routes come from our own /api/route. The server may try two services (8 s each), so wait longer than that.

export function formatDistance(m) {
  const r = Math.round(m);
  return r < 1000 ? `${r} m` : `${(m / 1000).toFixed(1)} km`;
}

export function formatDuration(s) {
  if (s < 60) return '<1 min';
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

export async function fetchRoute(from, to, mode) {
  const q = new URLSearchParams({ fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng, mode });
  const res = await fetch(`/api/route?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`route ${res.status}`);
  return res.json();
}

const GOOGLE_MODE = { driving: 'driving', walking: 'walking', cycling: 'bicycling' };

export function googleMapsUrl(from, to, mode) {
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=${GOOGLE_MODE[mode] || 'driving'}`;
}
