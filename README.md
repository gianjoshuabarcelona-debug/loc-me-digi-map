# Loc Me Digi-Map

A web map of **San Vicente, Camarines Norte**: the concept of the Loc Me Digi-Map Android app (IS107) running in the browser.
A phone mock-up sits in the middle of the page. Click it and it zooms into a full-screen map with search, pins,
Explore, Favorites, Details and Directions (Drive, Walk or Cycle).

This is an online site. The map tiles come from OpenStreetMap and the road routes come from OpenRouteService,
so the browser needs an internet connection.

## Setup
```
npm install
cp .env.example .env     # then set ORS_API_KEY in .env
```
`ORS_API_KEY` is your OpenRouteService key. It is read on the server only and is never sent to the browser.
`.env` is git-ignored; never commit it. Without a key the site still runs, but directions fall back to a
straight dashed line with an "Open in Google Maps" link.

## Run
```
npm start        # http://localhost:3000
npm run dev      # auto-restart on changes
npm test         # node:test suite (route handler, no network)
```
Open it through the server; the JS modules do not load from a double-clicked file.

## API
- `GET /api/destinations`: the list of destinations (`id`, `name`, `tag`, `desc`, `lat`, `lng`, optional `barangays` for Explore grouping and search, and optional `accessMode`).
  Served from `data/destinations.json`.
- `GET /api/route?fromLat=&fromLng=&toLat=&toLng=&mode=driving|walking|cycling`: a road route from OpenRouteService.
  Returns `{ mode, distance (m), duration (s), path: [[lat,lng],...], steps: [{ text, distance (m) }] }`.
  Errors: `400` bad parameters, `429` more than 20 requests per minute per IP, `503` no `ORS_API_KEY`,
  `502` the routing service failed or timed out. Routes are cached for 10 minutes to save the free quota.
- Routes in any transport mode draw an approximate dashed connector from the routed endpoint to any destination pin when the gap exceeds 30 m. It represents off-road access, not a verified trail.
- `GET /api/health` and `GET /api/destinations/:id` are also available.

## Structure
```
server.js                Express app (serves /public, Leaflet at /vendor/leaflet, and /api)
routes/api.js            /api routes (destinations, route, health)
routes/route.js          OpenRouteService client and /api/route handler (key stays on the server)
data/destinations.json   Curated San Vicente destinations and tourist spots
test/route.test.js       Tests for /api/route (mocked fetch)
public/
  index.html             Page: topbar + phone
  css/                   base, stage (zoom transition), app-preview (phone, panels, map pins), responsive
  js/                    main (wiring), stage (phone <-> full-screen zoom), preview (app screens),
                         map (Leaflet), data (center, tiles, loads destinations from /api), route (directions
                         API calls and formatting), favorites, utils
```

## Notes
- Map tiles come from OpenStreetMap (`TILE_URL` in `public/js/data.js`).
- Clickable barangay labels use explicit map-label coordinates where available; otherwise they fall back to the barangay centre.
- Map center (14.1064, 122.8731) is from PhilAtlas. Tourist entries include exact, approximate, and Plus Code-resolved pins; descriptions flag locations that need confirmation.
- `npm run clip:barangays` clips the saved barangay polygons to `data/boundary.json`; exact internal barangay lines still depend on the source geometries in `data/barangays.json`.

## Database
SQLite through Node's built-in `node:sqlite` (Node 22.13 or newer; it prints an ExperimentalWarning, which is harmless). `db.js` creates `data/locme.db` on first start and fills it from `data/destinations.json` and `data/barangays.json`. The API reads from the database. `npm run db:reset` deletes the file so the next start rebuilds it from the JSON. On Render's free plan the file is rebuilt on every deploy or restart.

## Deploy (Render)
1. Push the repo to GitHub (`.env` and `data/*.db` are git-ignored).
2. Render: New > Blueprint (uses `render.yaml`), pick the repo.
3. In the service's Environment tab set `ORS_API_KEY`.
4. Free services sleep after about 15 minutes idle; the first visit afterwards takes about a minute.
