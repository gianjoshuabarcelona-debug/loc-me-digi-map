import { loadDestinations, loadBarangays, loadBoundary, loadPlaces, makePin } from './data.js';
import { initMap, flyIn, flyOut, drawBarangays, drawBoundary, showExtras } from './map.js';
import { initPreview, openDetails, pickPlace, show, dismissDetails, isDetailsOpen } from './preview.js';
import { initStage } from './stage.js';

try {
  await loadDestinations();
} catch {
  // Still start the map and phone so the page is usable apart from the pins.
  const hint = document.getElementById('hint');
  if (hint) hint.textContent = 'Could not load destinations. Please refresh.';
  document.getElementById('destEmpty').textContent = 'Could not load destinations. Please refresh.';
}

initMap({
  onSelect: openDetails,
  onPick: (lat, lng) => pickPlace(makePin(lat, lng)),
  isDetailsOpen,
  onDismissDetails: dismissDetails,
});
loadBarangays().then(fc => drawBarangays(fc, openDetails)).catch(() => {}); // borders are a bonus; ignore failures
loadBoundary().then(drawBoundary).catch(error => console.error('Could not load San Vicente boundary:', error));
initPreview();
// Other places are a bonus: on failure say so and offer a retry; the rest of the map still works.
const placesNote = document.getElementById('placesNote');
function loadExtras() {
  placesNote.hidden = true;
  loadPlaces().then(() => showExtras(openDetails)).catch(() => { placesNote.hidden = false; });
}
document.getElementById('placesRetry').addEventListener('click', loadExtras);
loadExtras();
initStage({
  onOpenEnd: flyIn, // after the phone has finished expanding, so the fit uses the full-size map
  onCloseStart: () => { show('map'); flyOut(); },
});
