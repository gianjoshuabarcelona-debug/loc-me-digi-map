const KEY = 'locme_favs';
let favs = [];
try { favs = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { favs = []; }

export const isFav = id => favs.includes(id);

export function toggleFav(id) {
  favs = isFav(id) ? favs.filter(i => i !== id) : [...favs, id];
  try { localStorage.setItem(KEY, JSON.stringify(favs)); } catch (e) { /* storage blocked: keep in memory */ }
}
