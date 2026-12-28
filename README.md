# Relay — street-level ride tracking

A TypeScript React/Vite web app with a Leaflet map, rider and driver modes, a bundled OpenStreetMap road graph, verified closure avoidance, live rerouting, road reports, and a demo fleet. The default pilot area is Westland, Netherlands.

## Run locally

```bash
npm install
npm run dev
```

- Web: `http://localhost:5173`
- API and Socket.IO: `http://localhost:3001`
- The Vite server proxies `/api` and `/socket.io`; the browser never needs a localhost API URL.

```bash
npm test
npm run build
```

## What works without credentials

- Interactive map with bundled dark map imagery; no map token is required.
- Simulated drivers that move and can be selected.
- Rider requests, demo trip progression, cancellation, and local trip history.
- Driver mode with foreground browser GPS or a simulated GPS option.
- A real OpenStreetMap road graph including residential, living, unclassified, and service roads.
- Dijkstra/A* routing that hard-blocks verified closures and penalizes reported damage or unverified closures.
- Road incident overlays, report submission, confirmation, clearing, and a demo closure simulator.
- Automatic rerouting when incidents change, with an explanation of avoided closures.
- Optional satellite reference layer. Imagery is not live and is not used to infer closures or police locations.

The demo fleet, demo incidents, and demo trips are explicitly labeled. No payments or real dispatch are performed.

## Optional live infrastructure

Copy `.env.example` to `.env` and configure only the services you intend to use:

- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`: shared driver presence and road reports across Vercel instances.
- `DATABASE_URL`: durable trip storage; run `npm run db:migrate` first. Set `DATABASE_SSL=true` when your provider requires verified TLS.
- `DRIVER_ACCESS_CODE`: optional access code required for driver sessions.
- `ROAD_ADMIN_TOKEN`: optional moderator token for clearing incidents.
- `ROAD_FEED_URL`: optional public GeoJSON feed for official road incidents; `ROAD_FEED_TOKEN` is optional. The feed is polled every 30 seconds. No external feed is contacted unless configured.

Expected GeoJSON feature properties include `kind` (`closure`, `damage`, `works`, `hazard`), `status`, `streetName`, `description`, `severity`, `reportedAt`, `radiusM`, and optionally `wayId`. Geometry may be a `Point` or `LineString`. Official feed items are treated as verified; community reports require two confirmations before hard-blocking a closure.

Vercel functions are stateless, so shared live state requires Redis/PostgreSQL. Without them, the deployed app remains a fully usable demo with browser-local trip state and road reports. Socket.IO is available in the standalone Node server; Vercel uses REST polling for compatibility with serverless hosting.

## Road intelligence limitations

- Satellite imagery is reference-only. It cannot reliably identify live road closures, damage, or police locations.
- No military scraping, covert data collection, or live police tracking is implemented.
- The bundled road graph is a pilot snapshot, not a guaranteed current road network. Configure an official road feed and refresh the graph for production.
- Routing is an illustrative pilot: it uses OpenStreetMap roads and a simple speed estimate, not traffic-aware turn-by-turn navigation.

## Vercel

The project includes `vercel.json`, a Vite build, and a TypeScript API function at `api/index.ts`. Use an existing Vercel project or explicitly create a dedicated one; do not overwrite an unrelated project. The frontend and API are deployed together.

## Data attribution

- Road graph and map data: © OpenStreetMap contributors, ODbL. The bundled graph is derived from public OSM data for the Westland pilot area.
- Dark basemap: © OpenStreetMap contributors; tiles from openstreetmap.de, darkened locally for the demo.
- Optional satellite reference: Esri World Imagery; imagery is not live.
