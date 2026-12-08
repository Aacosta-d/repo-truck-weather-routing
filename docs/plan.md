# Weather-Aware Truck Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and publish an app that recommends the safest of three truck routes from weather at the truck's ETA.

**Architecture:** A stateless Django API owns routing, weather, risk and ranking. Domain logic is pure Python with no Django or HTTP imports; provider clients sit at the edge. React renders the result, and downloads the 48-hour corridor once so slider movement never uses the network.

**Tech Stack:** Python 3.11, Django 5.2, DRF, httpx, pytest, ruff; React 19, TypeScript strict, Vite, MapLibre GL, TanStack Query, Vitest, Playwright.

**Spec:** [spec.md](spec.md)

## Global Constraints

- UI, code, commits and docs are in English. Commits have no AI co-author or attribution trailer.
- Risk and ranking live only in the backend. The frontend never recomputes them.
- Distances are miles, speed mph, precipitation in/hr, API times ISO 8601 UTC.
- `TOMTOM_API_KEY` exists only in the backend environment. `.env` is ignored by git.
- Automated tests use recorded fixtures, never live APIs.
- At most 500 weather locations per trip: 350 for checkpoints, 150 for the corridor.
- Performance targets: slider update under 16 ms; trip response under 8 s for 1,000 miles at 25-mile sampling; initial JS under 450 KB gzip.

## Review Focus

1. All routes contain No Travel: show "Do not depart", with no recommended route (Tasks 1, 5).
2. Coast to coast at 10 miles exceeds the weather budget: explain and suggest 25 miles (Task 4).
3. A provider times out or returns 429: show a retryable message and keep the form values (Tasks 4, 5).
4. Departure falls in a daylight-saving gap, or the trip crosses time zones: reject the nonexistent time; label every ETA with its zone (Tasks 4, 5).
5. The user submits a second trip before the first finishes: the old response never replaces the new one (Task 5).

## File Structure

```text
backend/
  config/                 Django settings, URLs
  trips/domain/risk.py    thresholds and load rules
  trips/domain/ranking.py route totals and recommendation
  trips/domain/geometry.py distances, checkpoints, overlap
  trips/domain/corridor.py corridor grid points
  trips/providers/        tomtom.py, open_meteo.py, errors.py
  trips/services.py       orchestration
  trips/api.py            serializers, views, error mapping
  tests/                  mirrors trips/, plus fixtures/
frontend/src/
  api/                    types.ts, client.ts
  trip/                   TripForm, RouteList, RouteSummary
  map/                    RouteMap, HeatmapLayer, heatmap.ts, ForecastSlider
  App.tsx
```

## API Contract

`GET /api/health` returns `{"status":"ok"}`.

`GET /api/places?q=` returns `Place[]`: `{name, region, lat, lon, timezone}`.

`POST /api/trips`
```text
request:  {origin: Place, destination: Place, departure_local: "2026-12-10T08:00",
           load_lb: int, interval_miles: 10|25|50}
response: {departure_utc, recommended_route_id: string|null, recommendation_reason: string|null, notice: string|null, routes: Route[]}
Route:    {id, rank, distance_miles, duration_minutes, arrival_utc, average_risk,
           miles_by_risk: Record<Risk, number>, geometry: [lon,lat][], checkpoints: Checkpoint[]}
Checkpoint: {mile, lat, lon, eta_utc, timezone, risk: Risk, cause: "wind"|"rain"|"snow"|null,
             wind_mph, gust_mph, rain_in_hr, snow_in_hr}
Risk:     "low"|"moderate"|"high"|"severe"|"no_travel"
```

`POST /api/corridor`
```text
request:  {points: [lon,lat][] (max 1000), departure_utc, load_lb}
response: {hours: string[49], spacing: degrees, cells: {lat, lon, risk: int[49]}[]}   # risk 0..4
```

Errors: `{code, message, field: string|null}`. Status 400 invalid input, 422 `trip_too_long_for_interval` or `no_route`, 503 `provider_unavailable`.

---

### Task 1: Risk and recommendation

**Files:** Create backend scaffold, `trips/domain/risk.py`, `trips/domain/ranking.py`; test `tests/domain/test_risk.py`, `test_ranking.py`.

**Produces:**
- `class Risk(IntEnum)`: `LOW=0, MODERATE, HIGH, SEVERE, NO_TRAVEL`
- `Weather(wind_mph, gust_mph, rain_in_hr, snow_in_hr)`, frozen dataclass of floats
- `assess(weather: Weather, load_lb: int) -> Assessment(risk: Risk, cause: str | None)`
- `summarize(miles: list[float], risks: list[Risk], total_miles: float) -> RiskSummary(miles_by_risk: dict[Risk, float], average: float)`
- `rank(routes: list[RankInput(id: str, summary: RiskSummary, duration_s: float)]) -> Ranking(order: list[str], recommended_id: str | None)`

- [ ] **Step 1:** Scaffold Django with pytest and ruff; `ruff check . && pytest` runs.
- [ ] **Step 2:** Write failing parametrized `test_assess`:

| wind | rain | snow | load | risk |
|---|---|---|---|---|
| 24.9 / 25 / 34.9 / 35 | 0 | 0 | 40000 | LOW / MODERATE / MODERATE / HIGH |
| 35 / 44.9 | 0 | 0 | 40001 | SEVERE |
| 45 / 54.9 | 0 | 0 | 30000 | SEVERE |
| 45 | 0 | 0 | 30001 | NO_TRAVEL |
| 55 | 0 | 0 | 0 | NO_TRAVEL |
| 0 | 0.09 / 0.10 / 0.25 / 0.50 / 1.00 / 1.01 | 0 | 0 | LOW / MODERATE / HIGH / SEVERE / SEVERE / NO_TRAVEL |
| 0 | 0 | 0.49 / 0.5 / 1.0 / 2.0 / 3.0 / 3.01 | 0 | LOW / MODERATE / HIGH / SEVERE / SEVERE / NO_TRAVEL |
| 26 | 0.6 | 0 | 0 | SEVERE, cause `rain` |

- [ ] **Step 3:** Write failing ranking tests. Each of the five criteria decides when earlier ones tie; No Travel miles lose to Severe miles; all routes with No Travel gives `recommended_id is None`; checkpoints at 0, 25, 40 of 40 miles represent 12.5, 20, 7.5 miles. Compare miles rounded to 0.1 and average to 0.01.
- [ ] **Step 4:** Implement; `pytest tests/domain` passes. Commit `feat: add risk rules and route ranking`.

### Task 2: Three truck routes with ETAs

**Files:** Create `trips/domain/geometry.py`, `trips/providers/errors.py`, `trips/providers/tomtom.py`; tests and `tests/fixtures/tomtom_*.json`.

**Produces:**
- `RoadRoute(points: list[tuple[float, float]], distance_miles: float, duration_s: float, progress: list[tuple[float, float]])`; points are `(lat, lon)`, progress is `(mile, elapsed_s)`
- `sample(route: RoadRoute, interval: int) -> list[Stop(mile, lat, lon, elapsed_s)]`, including both ends
- `overlap(a: RoadRoute, b: RoadRoute) -> float`, share of `a` sampled each mile that lies within 1 mile of `b`
- `find_routes(origin, destination, departure_utc, load_lb) -> list[RoadRoute]`, one to three routes, coordinates as `(lat, lon)`
- `ProviderUnavailable`, `NoRoute`

- [ ] **Step 1:** With the user's key, record Dallas–Houston, Chicago–Denver and New York–Los Angeles, `travelMode=truck`, `maxAlternatives=2`, coded instructions. Confirm instruction offsets and times are present, and check whether circle waypoints are accepted. Record the current free quota in the spec.
- [ ] **Step 2:** Write failing tests: a 60-mile route at 25 gives miles 0, 25, 50, 60; a 50-mile route at 25 gives 0, 25, 50; ETA follows uneven `progress`, not average speed; identical routes overlap 1.0; 429, 5xx and timeout raise `ProviderUnavailable`.
- [ ] **Step 3:** Write failing fallback tests: a missing route is filled from a via point; candidates overlapping an accepted route by more than 0.85 or taking over 1.6 times the fastest are rejected; no valid candidate returns fewer routes.
- [ ] **Step 4:** Implement. Via points sit perpendicular to the trip at the fastest route's midpoint, offset by ±12% then ±20% of straight-line distance, tried in order until three routes exist. Use a circle waypoint with radius 5% of that distance if Step 1 accepted it, otherwise a plain point. Vehicle weight is load plus 35,000 lb, capped at 80,000 lb; max speed is 65 mph.
- [ ] **Step 5:** Tests pass; inspect all three recorded trips on a map for spurs or U-turns at via points. Commit `feat: add truck routing with distinct alternatives`.

### Task 3: Weather at ETA and corridor grid

**Files:** Create `trips/providers/open_meteo.py`, `trips/domain/corridor.py`; tests and fixture.

**Consumes:** `Weather`, `ProviderUnavailable`.

**Produces:**
- `Forecast.at(when: datetime) -> Weather`
- `cell(lat, lon) -> tuple[float, float]`, snapped to 0.1 degree
- `get_forecasts(cells: set[tuple[float, float]]) -> dict[tuple[float, float], Forecast]`
- `search_places(q: str) -> list[Place]`
- `corridor_cells(points, max_cells=150) -> list[tuple[float, float]]`

- [ ] **Step 1:** Write failing tests: wind 20 at 10:00 and 30 at 11:00 gives 25 at 10:30; precipitation at 10:30 uses the 11:00 bucket and at 11:00 uses the 11:00 bucket; rain adds showers; a null value or time outside the forecast raises `ProviderUnavailable`.
- [ ] **Step 2:** Write failing tests: cached cells are not requested again within one hour; 120 cells make two requests of at most 100; every corridor cell is within `max(35 miles, grid spacing)` of the route; a coast-to-coast corridor has at most 150 cells.
- [ ] **Step 3:** Implement. Batches run concurrently with a 10 s timeout. Grid spacing starts at 0.25 degrees and grows by 0.25 until the cap is met.
- [ ] **Step 4:** Tests pass. Commit `feat: add forecasts at ETA and corridor grid`.

### Task 4: Trip API

**Files:** Create `trips/services.py`, `trips/api.py`, `config/urls.py`; test `tests/test_api.py`.

**Consumes:** Tasks 1–3. **Produces:** the API contract above.

- [ ] **Step 1:** Write failing contract tests with fake providers: full response shape; miles by risk sum to distance within 0.1; each checkpoint uses its own ETA; the order matches `rank`.
- [ ] **Step 2:** Write failing error tests: same origin and destination, load -1 and 80001, interval 20, past departure, departure over 13 days ahead, and `2027-03-14T02:30` in `America/Chicago` (with the clock fixed at 2027-03-10) return 400 with `field`; 351 unique checkpoint cells return 422 suggesting the next interval; provider failure returns 503.
- [ ] **Step 3:** Implement. Checkpoint time zones come from Open-Meteo `timezone=auto`, with all calculations in UTC. Simplify returned geometry to at most 2,000 points per route. Throttle trips and corridor to 20 requests per minute per IP.
- [ ] **Step 4:** Tests pass; time a live Chicago–Denver request against the 8 s target. Commit `feat: expose trip and corridor API`.

### Task 5: Trip form, map and route comparison

**Files:** Create frontend scaffold, `src/api/*`, `src/trip/*`, `src/map/RouteMap.tsx`, `src/App.tsx`; component tests.

**Consumes:** API contract; develop against a fixture shaped like it.

- [ ] **Step 1:** Write failing component tests: the form sends the exact request; "Do not depart" appears and no route has a Recommended badge when `recommended_route_id` is null; a 503 keeps form values and offers Retry; a late first response does not replace the second; ETAs include the zone abbreviation.
- [ ] **Step 2:** Implement form with debounced place search, interval selector, and route cards showing time, distance, arrival, average risk and miles by risk. The recommended card states why it won.
- [ ] **Step 3:** Implement the map: route lines colored by checkpoint risk, the selected route emphasized, checkpoints as a GeoJSON circle layer with ETA and weather popups, and a legend. Do not use DOM markers for checkpoints. Risk is always labelled in text as well as color.
- [ ] **Step 4:** Tests and `npm run build` pass; check at 1440 px and 390 px, and by keyboard. Commit `feat: add trip planner and route map`.

### Task 6: Heatmap and 48-hour slider

**Files:** Create `src/map/heatmap.ts`, `HeatmapLayer.ts`, `ForecastSlider.tsx`; tests.

**Produces:** `buildGrid(corridor, paths, width, height, bounds) -> Grid`; `renderHour(grid, cells, hour: number, out: ImageData) -> void`.

- [ ] **Step 1:** Write failing tests: a pixel on a cell takes that cell's color; hour 1.5 blends hours 1 and 2; pixels beyond the corridor are transparent; moving the slider makes no network request.
- [ ] **Step 2:** Implement. Precompute bilinear weights for the 4 surrounding cells once per trip on a canvas of at most 256 px per side, spaced in Web Mercator. Each change redraws that canvas inside `requestAnimationFrame` and updates a MapLibre canvas source under the route lines, without React re-rendering the map.
- [ ] **Step 3:** Add slider from 0 to 48 with play/pause, keyboard support, and the selected time in the origin's zone. The heatmap loads after routes appear; if it fails, routes remain usable and the panel offers Retry.
- [ ] **Step 4:** Tests pass; a Chrome profile on New York–Los Angeles with 4x CPU throttling shows updates under 16 ms. Record the result in the README. Commit `feat: add corridor heatmap and forecast slider`.

### Task 7: Verify, publish and document

**Files:** Create `README.md`, `.github/workflows/ci.yml`, `backend/Dockerfile`, `frontend/netlify.toml`, `frontend/e2e/trip.spec.ts`.

- [ ] **Step 1:** Add one Playwright flow with mocked API: plan a trip, switch route, open a checkpoint, move the slider. CI runs lint, type check, tests and build.
- [ ] **Step 2:** With the user's approval and accounts, publish the repo, backend on Render and frontend on Netlify. Restrict CORS to the Netlify origin. The page calls `/api/health` on load and shows "Waking up the server" after 3 s.
- [ ] **Step 3:** In a private window on the hosted app, run all three recorded trips. Hand-check three checkpoints against Open-Meteo and the risk table. Confirm Render's shared IP is not exhausting the weather quota; if it is, move the backend to a host with its own IP.
- [ ] **Step 4:** Write the README: screenshot, setup, architecture diagram, risk decisions, tradeoffs, measured performance, limitations and a truthful "How I used AI". Prepare a Loom outline for the user to record.
