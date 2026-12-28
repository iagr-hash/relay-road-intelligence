# Real-Time Ride-Sharing Driver Tracking — System Design Guide

**Scope:** MVP architecture and implementation blueprint for a responsive website with rider and driver experiences.  
**Status:** Proposed design; no application is implemented or deployed by this document.  
**Product reference:** Uber/Bolt-style interactions; no proprietary branding, assets, or integrations are assumed.  
**Audience:** Product, frontend, backend, infrastructure, and QA teams.

## Contents

1. [Product scope and user flows](#1-product-scope-and-user-flows)
2. [Architecture and stack decisions](#2-architecture-and-stack-decisions)
3. [Frontend design and map behavior](#3-frontend-design-and-map-behavior)
4. [Automatic area detection and geofencing](#4-automatic-area-detection-and-geofencing)
5. [Real-time location pipeline](#5-real-time-location-pipeline)
6. [API and event contracts](#6-api-and-event-contracts)
7. [Data model and storage](#7-data-model-and-storage)
8. [Dispatch, trip lifecycle, and ETA](#8-dispatch-trip-lifecycle-and-eta)
9. [Security, privacy, and reliability](#9-security-privacy-and-reliability)
10. [Infrastructure, scaling, and operations](#10-infrastructure-scaling-and-operations)
11. [Implementation plan and acceptance criteria](#11-implementation-plan-and-acceptance-criteria)
12. [Open decisions and references](#12-open-decisions-and-references)

---

## 1. Product scope and user flows

### MVP feature matrix

| Feature | MVP behavior | Out of scope for MVP |
| --- | --- | --- |
| Interactive map | Show nearby available drivers, rider position, selected pickup, and service-area boundary; pan, zoom, and recenter | 3D vehicles, street-level imagery, global routing |
| Driver availability | Authenticated drivers can go online/offline; only valid, recent online pings make them discoverable | Multi-vehicle switching, shift scheduling, earnings dashboard |
| Automatic area detection | Resolve coordinates to a configured service zone on load; provide manual selection if unavailable | IP-based location, unrestricted geocoding, nationwide launch |
| Live tracking | Show movement of available drivers approximately; show the assigned driver precisely to the trip’s rider | Public exact driver tracking, historical playback |
| ETA and distance | Show pickup ETA and distance after assignment; label road estimates and stale values | Traffic guarantees, predictive demand, dynamic pricing |
| Ride requests | Rider sets pickup and destination, requests a ride, sees assignment and trip progress, and can cancel | Payment processing, surge pricing, pooled rides, scheduling, ratings |
| Geofence feedback | Confirm entry into a service zone; warn on exit, overlap, or unsupported location | Automatic trip completion or zone-based billing |

### Driver flow

1. Sign in as a driver; obtain a short-lived token with a driver role and driver ID.
2. Tap **Go Online**; request foreground geolocation permission and explain when location is shared.
3. Start an online session; send a first valid fix and then GPS updates every **3 seconds** while foregrounded. The API acknowledges the toggle; a valid fix is needed before appearing on the map.
4. Resolve the service zone on the server and join its available-driver pool if eligible. Notify the client when the zone changes; if outside coverage, remain online but not discoverable.
5. Receive a ride offer, accept or decline it; if accepted, enter the assigned trip and continue streaming. The assigned rider sees precise tracking; public discovery does not list a busy driver.
6. Mark arrival and start/end the trip explicitly. Tap **Go Offline** to stop streaming and remove public availability. Offline is not allowed while a trip is active without an explicit cancellation policy; for MVP, show a clear error and require the driver to end or cancel the trip first.
7. If GPS stops, permission is revoked, or the page is backgrounded, display a warning and stop advertising stale availability. Reconnecting must not silently resume availability after an explicit offline action.

### Rider flow

1. Open the map; request geolocation with a clear purpose, or choose a service zone/pickup manually. The map must remain usable if permission is denied.
2. Fetch a nearby-driver snapshot for the resolved zone, then subscribe to that zone’s updates. Show count, approximate markers, and clear empty/loading states.
3. Sign in before creating a trip; select or confirm pickup and destination. Submit an idempotent ride request and display searching, offer, and assignment states.
4. Once assigned, fetch the authoritative trip snapshot and subscribe to its private room. Show vehicle details, driver name if appropriate, ETA, and live movement. No exact driver position before assignment.
5. Track arrival and trip progress; allow cancellation according to an explicit policy. On completion, end tracking and remove the private subscription.

## 2. Architecture and stack decisions

### Recommended MVP deployment

```text
Rider web app / Driver web app (React + TypeScript)
  | HTTPS: REST / JSON                  | WSS: Socket.IO
  v                                     v
CDN / TLS ingress ----------------> Node.js / Express API + Socket.IO
                                       |                 |
                                       | SQL             | Redis client / adapter
                                       v                 v
                              PostgreSQL + PostGIS   Redis (geo, presence, pub/sub)
                                       |
                              Routing / ETA provider (server-side)
```

The real-time gateway and HTTP API can share a Node process for the pilot; separate modules still enforce boundaries. The supplied Go/Python microservice remains a scale-out option. If a dedicated gateway is required from day one, use a separately deployed **Node/Socket.IO** gateway for protocol alignment, or validate a compatible Go/Python Socket.IO implementation before adopting it. **Do not** connect a Socket.IO browser client to an ordinary Go/Python WebSocket endpoint; Socket.IO adds a protocol that raw WebSockets do not implement. Switching to native WebSockets is possible but requires changing both client and server contracts and implementing reconnect/ack behavior explicitly.

| Layer | Recommendation | Rationale |
| --- | --- | --- |
| Frontend | React + TypeScript; Mapbox GL JS via a compatible React-Map-GL integration | WebGL maps, typed contracts, responsive interface; pin compatible versions |
| Geospatial UI | Turf.js `booleanPointInPolygon` | Lightweight zone checks and UI hints; not authoritative |
| API and authentication | Node.js + Express + TypeScript; JWT access tokens | Straightforward API and role checks; keep auth/dispatch modules separate |
| Real-time transport | Socket.IO client/server; WebSocket preferred, polling fallback | Rooms, reconnects, and acknowledgements; the payload is application-defined |
| Persistent data | PostgreSQL + PostGIS | Relational trip integrity and spatial zone operations |
| Ephemeral data | Redis 7+ geospatial indexes, hashes, and TTLs | Fast nearby lookup and presence; not a durable trip ledger |
| Routing | Mapbox Directions or equivalent; server-side provider adapter | Road distance/ETA; isolate the provider for cost and portability |
| Optional scale-out | Go or Python/FastAPI WebSocket microservice | Split when measured load warrants it; use compatible Socket.IO or explicitly migrate the protocol |

**Boundary of truth:** PostgreSQL owns identities, zones, trips, assignments, and audit-relevant state. Redis owns disposable, live driver presence and spatial indexes. The browser owns presentation state only. The server derives identity, zone, availability, and authorization from trusted state; client claims are never authoritative.

## 3. Frontend design and map behavior

### Component structure

| Component | Responsibilities |
| --- | --- |
| `MapContainer` | Responsive full-screen map, viewport handling, zone overlays, marker rendering, recenter, and map accessibility fallback |
| `DriverMarker` | Custom SVG vehicle marker, heading rotation, per-driver state, and smooth movement |
| `TrackingSidebar` | Driver/vehicle details, status, ETA, distance, trip actions, and stale-location warnings; bottom sheet on mobile |
| `GeofenceAlertBanner` | Announce detected zone, unsupported location, or exit; never silently switch service areas |
| `DriverAvailabilityToggle` | Go Online/Offline; expose permission, GPS, and connection state separately |
| `RideRequestPanel` | Pickup/destination selection, request, search, assignment, and cancellation |
| `LocationPermissionPanel` | Explain permission and provide manual entry or retry without blocking the entire app |

### State and rendering

- Use a map keyed by **opaque public driver ID** for discovery and a separate authorized trip state for precise tracking. Maintain subscriptions independently of rendering.
- Fetch an initial REST snapshot on map load, reconnect, zone change, or trip restoration; then apply live deltas. Use a sequence/version to ignore out-of-order updates; resync if a gap is detected.
- Animate from the previous to the latest accepted point using `requestAnimationFrame`; interpolate over the observed interval, capped at ~3 seconds. Interpolate heading via the shortest angular path; hide or hold heading when unknown. Do not extrapolate indefinitely or animate stale points.
- On the first point, a large jump, a zone change, a reconnect, or a stale fix, snap to the latest point instead of animating across the map. Never show an exact public position for an unassigned driver.
- Use a single animation loop or a GeoJSON symbol layer for many markers; benchmark DOM markers before adopting them at scale. Cluster or cap displayed markers when dense, without implying that a count is a guaranteed ride supply.
- Represent map coordinates as `[lng, lat]` for Mapbox/GeoJSON; keep API and database examples explicit. Keep an accessible list of nearby drivers and textual ETA/status alternatives; do not rely on color alone.
- Show distinct states for loading, empty, denied permission, unsupported area, offline, GPS unavailable, reconnecting, stale ETA, and failed request. Provide manual selection, retry, and cancel actions.

## 4. Automatic area detection and geofencing

1. Request foreground location only after explaining its purpose; use `getCurrentPosition` for a rider snapshot and `watchPosition` only for an online driver. HTTPS is required for browser geolocation; permission denial or timeout must fall back to manual selection, not an IP-derived guess.
2. Send coordinates to `POST /v1/zones/resolve`. The server tests configured zone polygons in PostGIS and returns the zone ID/name, support status, and polygon revision. Use a valid coordinate and a usable accuracy value; a poor GPS fix may not be authoritative for a boundary.
3. For non-overlapping pilot zones, resolve by polygon containment. For overlap, apply an explicit priority or return a selection choice; never silently pick an arbitrary result. Do not assume a neighborhood name from a reverse-geocoder is a service zone.
4. Turf.js may evaluate the same zone geometry for fast UI feedback, but the server is authoritative for pool membership, dispatch, and service eligibility. A client-side alert is not an authorization event.
5. Hysteresis: for example, require 2 valid samples at least 5 seconds apart before changing the zone; apply the same boundary policy server-side. Show a “confirming zone” state while uncertain. A boundary transition must not double-list a driver in two zones.
6. For a driver outside a configured zone, keep the online intent visible but remove them from public availability. For a rider outside coverage, allow manual pickup in a covered zone and clearly label that pickup as manually selected.
7. On zone change, unsubscribe the old room, fetch a new snapshot, and subscribe to the new room. Do not leak the old area’s markers. Version zone geometry so that a client can refresh stale boundaries.

## 5. Real-time location pipeline

### Cadence and update flow

| Stage | Proposed default |
| --- | --- |
| Driver GPS transmission | Every 3 seconds while foregrounded and online; throttle to 3–5 seconds if required by device/network conditions |
| Rider delivery | At most 1 event/second for a driver to a rider by default; 3-second cadence is normal unless extra samples exist. Do not claim 1-second GPS cadence from a 3-second source |
| Public marker precision | Approximate coordinates, refreshed at most every 3 seconds; exact precision only for the assigned trip room |
| Freshness | Mark stale after 15 seconds; remove public availability after 30 seconds without a valid update. A trip may retain its last known point longer and show “last seen” |
| Reconnect | Use exponential backoff with jitter; obtain an HTTP snapshot, then resume the current room and latest sequence |

**Driver ping path:** validate authentication and active driver session → validate coordinates, sequence, timestamp, accuracy, and speed plausibility → resolve zone if needed → update Redis presence/geo index → publish a sanitized public event to the relevant zone and, if assigned, an exact event to the authorized trip room → send an acknowledgement. Persist trip state and material transitions in PostgreSQL; **do not** write every GPS ping to PostgreSQL for this MVP.

**Server protections:** reject invalid coordinates, implausible jumps, and stale/out-of-order samples; do not trust a client-provided driver ID, zone, availability flag, or ETA. Do not use one device timestamp to rewrite the server’s ordering: compare it to server receive time with a small skew allowance, and use a monotonic per-session `seq` for ordering. Track whether a driver is assigned so that a public marker cannot remain discoverable while busy.

**Presence expiry:** Redis GEO members do not expire individually. Keep a separate expiry index keyed by driver ID and a driver-to-zone index; a sweeper removes stale geo members and publishes `driver:removed`. For example, use `live:expiry` and `live:zone` alongside the per-driver presence hash. An explicit offline action must also remove the entry immediately. If Redis is unavailable, disable new discovery rather than presenting old results as fresh.

**Event reliability:** Socket.IO acknowledgements confirm receipt, not durable processing. For control actions, use REST with an idempotency key and read the authoritative state after reconnect. Location pings are lossy; a new snapshot repairs gaps. Use the adapter for fan-out across instances, not as a durable event log.

## 6. API and event contracts

### REST API (illustrative; all examples are fictional)

All authenticated calls use `Authorization: Bearer <access-token>`; endpoints below are prefixed `/v1`. Error body: `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`. Use `400` invalid input, `401` unauthenticated, `403` unauthorized, `404` unknown, `409` conflicting state/idempotency key, `422` invalid domain input, `429` rate-limited, and `503` temporarily unavailable.

| Method / endpoint | Caller | Behavior |
| --- | --- | --- |
| `POST /auth/login` | Rider/driver | Establish an authenticated session; return short-lived JWT and refresh strategy |
| `POST /zones/resolve` | Guest/rider/driver | Body `{lat,lng,accuracyM}`; return zone ID, name, support flag, and revision |
| `POST /nearby` | Guest/rider | Body `{zoneId,lat,lng,radiusM}`; return approximate available drivers and snapshot version; default radius 5,000 m, max 10,000 m for pilot |
| `POST /drivers/online` | Driver | Start session; return `sessionId`; validate driver eligibility and availability |
| `POST /drivers/offline` | Driver | Stop session, clear public presence, and reject if trip is active unless cancellation is explicitly allowed |
| `POST /trips` | Rider | Body includes pickup/destination and `Idempotency-Key`; return trip ID/state |
| `GET /trips/:id` | Trip rider/driver | Authoritative snapshot including version, participants, and last known position as permitted |
| `POST /trips/:id/cancel` | Trip rider/driver | Cancel or transition according to policy; idempotent |
| `POST /trips/:id/events` | Assigned driver | Actions `arrived`, `started`, `completed`; enforce state transitions and trip ownership |
| `POST /trips/:id/offers/:offerId/accept` | Offered driver | Accept the offer; enforce expiry and assignment race |
| `POST /trips/:id/offers/:offerId/decline` | Offered driver | Decline the offer; an expired/claimed offer cannot be accepted or declined again |

### Socket.IO events

Authenticate at handshake, derive actor ID from the token, and validate room membership server-side. Room names are internal, for example `zone:{zoneId}` and `trip:{tripId}`. Never accept a raw driver ID from a rider to subscribe to a private feed.

| Direction / event | Payload or behavior |
| --- | --- |
| Driver → server `driver:location` | `{sessionId, seq, lat, lng, heading, speedMps, accuracyM, timestamp}`; server acknowledges `{ok, seq, serverTimestamp}` or an error |
| Rider → server `zone:subscribe` | `{zoneId}`; validate zone support; return a snapshot version so the client can reconcile with REST |
| Rider → server `zone:unsubscribe` | `{zoneId}`; remove old room membership |
| Trip participant → server `trip:subscribe` | `{tripId}`; require rider/driver participation and active/appropriate trip state |
| Server → zone `driver:updated` | `{publicDriverId, lat, lng, heading, updatedAt, seq, zoneId}`; approximate coordinates; no contact information |
| Server → zone `driver:removed` | `{publicDriverId, reason}`; reasons include `offline`, `stale`, `assigned`, `zone_changed` |
| Server → trip `trip:location` | `{tripId, lat, lng, heading, speedMps, accuracyM, serverTimestamp, seq}`; exact position for authorized participants |
| Server → trip `trip:updated` | `{tripId, state, version, etaSeconds, distanceMeters, updatedAt}`; null ETA when unknown |
| Server → driver `ride:offer` | `{offerId, tripId, pickup, expiresAt}`; use a private driver room; never expose rider identity unnecessarily |
| Server → driver `driver:zone_changed` | `{zoneId, supported, reason}`; UI hint only; server membership is authoritative |

Example driver ping (not a real location):

```json
{
  "sessionId": "session-example",
  "seq": 42,
  "lat": 52.0,
  "lng": 4.0,
  "heading": 90,
  "speedMps": 8.3,
  "accuracyM": 12,
  "timestamp": 1760000000000
}
```

`lat` must be `[-90, 90]`, `lng` `[-180, 180]`, heading `[0, 360)` or `null`, and speed/accuracy non-negative or `null` when unknown. Use epoch milliseconds consistently; `serverTimestamp` is assigned by the server. A session ID is reused on reconnect; a new deliberate Go Online after offline starts a new session. Ignore old-session updates. Rate-limit pings and room subscriptions, and bound event size.

## 7. Data model and storage

### PostgreSQL + PostGIS (durable)

| Table | Suggested fields / constraints |
| --- | --- |
| `users` | `id UUID PK`, `role` (`rider`/`driver`), verified identity fields, `created_at`; never store plaintext passwords |
| `drivers` | `user_id UUID PK/FK`, `vehicle_label`, `vehicle_type`, `approval_status`, `created_at`; keep sensitive vehicle/identity fields private |
| `zones` | `id`, `name`, `geometry` (PostGIS `MULTIPOLYGON`, SRID 4326), `revision`, `priority`, `active`; GiST spatial index; validate polygons |
| `trips` | `id UUID PK`, `rider_id FK`, `driver_id FK nullable`, `pickup_point`, `destination_point`, `state`, `version`, `requested_at`, `assigned_at`, `started_at`, `completed_at`, `cancelled_at`; constrain state and ownership |
| `trip_offers` | `id UUID PK`, `trip_id FK`, `driver_id FK`, `state`, `expires_at`; unique active offer per driver/trip as applicable |
| `trip_events` | `id`, `trip_id FK`, `type`, `actor_id`, `created_at`, minimal metadata; append-only audit trail |
| `idempotency_keys` | `key`, `actor_id`, `request_hash`, `response`, `expires_at`; unique `(actor_id,key)` |

Use a transaction and row lock/conditional update when assigning a trip so that two requests cannot claim the same driver. Make assignment unique for active trips per driver; a partial unique index can enforce this where supported. `trips.version` increments on authoritative changes. If storing pickup/destination geometry, use `geography(Point,4326)` for distance in meters; zone geometry can use `geometry(MultiPolygon,4326)` and a GiST index. Keep durable GPS history out of MVP unless explicitly required and justified.

Illustrative PostGIS zone lookup (parameterized; no client-supplied SQL):

```sql
SELECT id, name, revision
FROM zones
WHERE active = TRUE
  AND ST_Covers(geometry, ST_SetSRID(ST_MakePoint($1, $2), 4326))
ORDER BY priority DESC, id
LIMIT 1;
```

`$1` is longitude and `$2` is latitude. The example assumes a configured tie-breaking priority; if overlapping zones should require user choice, return all matches instead. `ST_Covers` includes polygon boundaries; a different boundary policy must be documented and mirrored in Turf.js.

### Redis (ephemeral and rebuildable)

| Key / structure | Purpose |
| --- | --- |
| `geo:available:{zoneId}` | GEO index containing only eligible, fresh drivers; use opaque public IDs as members, plus a separate private lookup if needed |
| `presence:{driverId}` | Hash of session ID, latest sequence, zone ID, exact last point, status and timestamps; TTL about 30 seconds; never exposed publicly |
| `live:expiry` | Sorted set: driver ID → expiry timestamp; used by a sweeper for expired geo members |
| `live:zone` | Hash: driver ID → last indexed zone and opaque public member ID; used to remove stale entries after presence TTL; delete after cleanup |
| `trip:{tripId}:driver:last` | Optional short-lived exact latest point for assigned-trip resync; TTL chosen separately and access-controlled |
| Socket.IO adapter channels | Cross-instance room fan-out; not durable storage and not an event history |

`GEOSEARCH` is preferred for new Redis code; `GEORADIUS` is deprecated as of Redis 6.2. The corresponding pilot query is:

```text
GEOSEARCH geo:available:zone-example FROMLONLAT 4.0 52.0 BYRADIUS 5 KM ASC COUNT 50
```

A radius lookup is a spatial prefilter, not a dispatch guarantee: filter stale/offline/busy drivers, verify eligibility, enforce zone policy, and calculate road ETA only for shortlisted candidates. Keep `COUNT` bounded and apply the 15-second freshness rule; `COUNT` can otherwise return stale or ineligible candidates before better ones are considered. Consider over-fetching and filtering, or a second query, if necessary. Use Redis scripts/transactions for coordinated index updates to avoid races; if Redis is lost, stop advertising old positions and rebuild from live driver pings, not from PostgreSQL GPS history.

## 8. Dispatch, trip lifecycle, and ETA

### Trip state machine

```text
SEARCHING -> OFFERED -> ASSIGNED -> ARRIVED -> IN_PROGRESS -> COMPLETED
    |           |           |          |              |
    +-----------+-----------+----------+--------------+-> CANCELLED
    |
    +-> NO_DRIVER
```

- `SEARCHING`: persist request and look for eligible drivers in the pickup zone, respecting configured service policy.
- `OFFERED`: send a private offer to one candidate at a time; expire after 15 seconds, then try the next candidate. Cap retries to avoid infinite searching.
- `ASSIGNED`: an eligible driver accepts before expiry; atomically claim the trip and remove that driver from public availability. Publish the assignment to both parties.
- `ARRIVED`: driver explicitly confirms arrival; optional proximity check is an aid, not a replacement for confirmation.
- `IN_PROGRESS`: driver explicitly starts the ride; `COMPLETED`: driver explicitly ends it. Then stop exact tracking and re-evaluate availability only if the driver remains online and eligible.
- `CANCELLED`: rider or driver may cancel according to policy; `NO_DRIVER`: no eligible candidate accepted within the configured search window. Both are terminal.
- Do not allow arbitrary state jumps, duplicate acceptance, or two active trips per driver. Store transitions durably and expose a consistent trip snapshot to reconnecting clients.

### ETA and distance

- Use a routing provider’s driving profile for road distance and duration; traffic-aware estimates are optional and must be identified as provider estimates, not guarantees.
- Compute pickup ETA from assigned-driver location to pickup, and trip ETA from pickup to destination when useful. Avoid calling the provider on every GPS ping; refresh every 15–30 seconds or on material changes, and cache/rate-limit requests.
- Return `etaSeconds` and `distanceMeters`, plus `source` (`routing`/`straight_line`), `calculatedAt`, and `stale`. If routing fails, show a clearly labeled straight-line distance only; do not silently present it as a road ETA.
- If the driver’s position is stale, show “location last seen …” and label ETA as stale or unavailable. Never present a fabricated ETA as live data.

## 9. Security, privacy, and reliability

### Security and privacy

- Use HTTPS/WSS, origin validation, short-lived JWTs, role-based checks, and revocation/expiry at handshake and for privileged actions. Do not put tokens in URLs or logs. A token alone must never grant access to an arbitrary trip or driver feed.
- Authorize room joins on the server: public zone rooms only expose approximate available drivers; exact tracking is limited to the rider and driver of an active trip. Recheck authorization after cancellation/completion and on reconnect.
- Rate-limit sign-in, zone queries, nearby searches, pings, and room changes. Use opaque public IDs and rotate them between online sessions; IDs must not expose internal user identifiers. Do not broadcast phone numbers, license plates, or exact pre-assignment coordinates.
- Use a documented, stable approximate position for public discovery (for example, a grid of 150–300 m as a pilot setting); evaluate privacy and abuse risk before launch. Approximation is not anonymization, and stable IDs can still reveal patterns; minimize access and retention.
- Do not persist raw GPS history in logs or a permanent table for MVP. Proposed initial retention: ephemeral presence ≤30 seconds and assigned-trip last position ≤60 seconds unless justified; operational logs exclude exact coordinates and tokens. Establish a separate, documented policy for trip/audit records and comply with applicable law, especially GDPR if operating in the EU.
- Explain foreground tracking, stop it when offline, and provide a manual alternative for denied permission. Browser GPS is not reliable when a tab is backgrounded or suspended; foreground-only is an MVP limitation, not a promise of continuous background tracking.
- Keep Redis and PostgreSQL private to the application; use authentication, TLS, least privilege, and dedicated credentials. Never expose a Mapbox secret token in the browser; use only a public token with appropriate scopes/URL restrictions. Keep routing secrets on the backend.

### Failure and recovery

| Failure | Expected behavior |
| --- | --- |
| GPS denied, unsupported, or inaccurate | Keep map functional, offer manual pickup/zone, and do not advertise the driver as available |
| WebSocket disconnection | Reconnect with backoff/jitter, fetch an HTTP snapshot, rejoin rooms, and reconcile sequence/version; stale markers are removed |
| Redis outage | Disable live discovery, show degraded state, and rebuild from new pings after recovery; do not substitute SQL for every GPS ping |
| PostgreSQL outage | Reject mutations that need durable consistency; do not assign rides in memory only; serve only explicitly stale/read-only information if safe |
| Routing provider failure/quota | Show cached ETA as stale or return a clearly labeled straight-line fallback; do not fake traffic data |
| Duplicate/out-of-order pings or requests | Sequence-check pings; idempotency-key mutations; ignore stale session/offer updates |
| Driver goes offline mid-trip | Keep trip state and last known point; require explicit cancellation or trip completion policy rather than silently dropping the rider |

## 10. Infrastructure, scaling, and operations

- Deploy static frontend assets behind HTTPS/CDN; deploy the API/Socket.IO service as a long-running, horizontally scalable process with an ingress that supports WebSockets and long-lived connections. Ordinary short-lived/serverless functions are not suitable for persistent Socket.IO connections without a managed realtime service or separate gateway.
- Use managed PostgreSQL with PostGIS and managed Redis where practical; keep them in a private network. Configure database migrations, least-privilege access, backups, restore tests, and monitoring from the start.
- For multiple Socket.IO instances, use the Redis adapter and sticky sessions if HTTP long-polling is enabled; configure proxy idle/read timeouts above heartbeat intervals. The adapter is for cross-instance fan-out, not persistence. Keep API replicas stateless; never use per-process memory as the sole presence store.
- For a dedicated Go/Python service, isolate ingestion/room fan-out first; keep trip assignment and durable state in the API until a clear ownership boundary exists. Choose a compatible Socket.IO implementation or migrate the protocol end to end; benchmark before committing to a second runtime.
- Monitor: active driver and rider sockets, pings/sec, ping rejection rate, stale drivers, reconnects, Redis index size/latency, nearby-query latency, assignment success/expiry, ETA provider failures, and end-to-end event latency. Use correlation IDs; redact tokens and precise location data.
- Proposed pilot SLOs (not measured guarantees): p95 nearby snapshot <300 ms, p95 location event propagation <1 second after server acceptance, and 99.9% API availability per month. Load-test 1,000 concurrent drivers at 3-second cadence (~333 pings/second) and 5,000 rider sockets; measure fan-out separately because room size drives outbound load. Validate actual capacity before public launch.
- Deploy with a canary, feature flags for dispatch/ETA changes, rollback for application releases, and forward-compatible database migrations. Alert on stale-driver spikes, socket errors, Redis errors, and ETA outages; rehearse restart/reconnect and Redis loss recovery.

## 11. Implementation plan and acceptance criteria

| Phase | Deliverables | Exit criteria |
| --- | --- | --- |
| 1. Foundations | Auth/roles; migrations; zones; frontend shell; local Redis/PostGIS; CI | Driver/rider roles enforced; one configured zone resolves correctly; tests and migrations pass |
| 2. Discovery | Go Online/Offline; location ingestion; nearby snapshot; public room and approximate markers | An online driver appears within 3 seconds of a valid ping; offline/stale driver is removed; denied GPS has manual fallback |
| 3. Trip and ETA | Ride request, offers/accept, private tracking, trip state machine, routing adapter | Only assigned rider/driver receive exact tracking; duplicate acceptance does not double-assign; ETA degrades safely |
| 4. Hardening | Reconnect/resync; zone transitions; access control; load and failure tests; observability | State recovers after reconnect and process restart; Redis loss does not expose stale results as live; load targets measured |
| 5. Pilot | Configured service area, operational runbook, privacy review, feedback and rollback | End-to-end driver/rider journeys pass on supported mobile browsers; pilot monitoring and incident ownership are in place |

### Minimum QA scenarios

- Permission granted, denied, revoked, timed out, unsupported browser, and manual pickup/zone selection.
- Online with valid/invalid/stale GPS, duplicate/out-of-order pings, reconnect, explicit offline, and process restart.
- Zone entry/exit, overlapping boundaries, unsupported location, stale zone revision, and no available drivers.
- Ride request, offer expiry/decline, duplicate acceptance, cancellation, reconnect mid-trip, and trip completion.
- Unauthorized room subscriptions, token expiry, spoofed driver IDs, and attempts to access exact pre-assignment coordinates.
- Routing outage, Redis outage, database outage, and multiple gateway replicas with sticky-session behavior.
- Mobile viewport, keyboard/screen-reader operation, slow network, battery-conscious foreground behavior, and safe degraded UI.

## 12. Open decisions and references

### Decisions to confirm before implementation

- **Launch geography:** which zones are in scope, who owns their polygons, and how overlap/coverage boundaries are defined.
- **Dispatch policy:** candidate ordering, offer timeout/retry limit, and cancellation rules; this guide proposes a 15-second offer and one candidate at a time.
- **Privacy:** public approximation granularity, retention schedule, and legal/privacy review for the operating market.
- **ETA provider:** traffic coverage, cost, quota, and fallback policy for the pilot geography.
- **Browser support:** foreground-only web tracking is a pilot assumption; if reliable background tracking is required, evaluate a native app or a separately justified architecture.

### Official references

- [Mapbox GL JS documentation](https://docs.mapbox.com/mapbox-gl-js/guides/)
- [Turf.js: booleanPointInPolygon](https://turfjs.org/docs/api/booleanPointInPolygon)
- [Socket.IO v4 introduction and protocol distinction](https://socket.io/docs/v4/)
- [Socket.IO Redis adapter](https://socket.io/docs/v4/redis-adapter/) and [multi-node deployment](https://socket.io/docs/v4/using-multiple-nodes/)
- [Redis GEOSEARCH](https://redis.io/docs/latest/commands/geosearch/) and [GEORADIUS deprecation](https://redis.io/docs/latest/commands/georadius/)
- [PostGIS ST_Covers](https://postgis.net/docs/ST_Covers.html) (zone containment) and [ST_DWithin](https://postgis.net/docs/ST_DWithin.html) (distance queries; geography distances are in meters)
- [MDN Geolocation API and secure-context requirements](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API)
