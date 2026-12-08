# Truck Weather Routing

Compare three truck routes by the weather the driver will meet on each one. The app checks the forecast at the truck's estimated arrival time along every route, applies wind, rain, snow and load rules, and recommends the safest option.

![Three truck routes from Cheyenne to Rapid City with the forecast risk along each one](docs/images/app.png)

**Live app:** https://truck-weather-routing.netlify.app

Built with React, TypeScript and MapLibre on the front end, and Django REST Framework on the back end.

## Run it locally

You need Python 3.11+, Node 24 and a free [TomTom API key](https://developer.tomtom.com).

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env          # then add your TomTom key
set -a && . ./.env && set +a
python manage.py runserver
```

```bash
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

Tests: `pytest` in `backend`; `npm test` and `npm run e2e` in `frontend`. They never call live APIs.

## Deploy

- **API:** `backend/vercel.json` runs Django as a Vercel function. `backend/Dockerfile` works on any container host. Set the variables listed in `backend/.env.example`. Open-Meteo limits free use by IP address, so a host that shares its address with busy apps may be refused.
- **Web app:** `netlify.toml` builds `frontend`. Set `VITE_API_URL` to the API's origin, such as `https://api.example.com`.

## How it works

```mermaid
flowchart LR
  UI[React app] -->|trip| API[Django API]
  API -->|truck routes| TomTom
  API -->|hourly forecasts| OM[Open-Meteo]
  API --> Domain[Risk rules and ranking]
  API -->|routes, then 48 h corridor| UI
```

1. TomTom returns truck routes for the load's gross weight. If it finds fewer than three distinct ones, the API tries detours to either side.
2. Each route gets a checkpoint every 10, 25 or 50 miles, with an ETA from TomTom's timed instructions.
3. Each checkpoint is classified from the forecast at that ETA.
4. Routes are ranked by No Travel miles, Severe miles, High miles, average risk, then travel time.

The rules live in [`backend/trips/domain`](backend/trips/domain), which has no framework or network code.

## Decisions

The assessment leaves some cases open. The main choices are below; [docs/spec.md](docs/spec.md) has the full list.

- **No Travel ranks first.** Counting only Severe miles would let an impassable route win. If all routes have No Travel miles, the app says "Do not depart".
- **Shared boundaries take the higher level.** Rain of 0.25 in/hr is High, not Moderate.
- **Sustained wind drives the rules.** Gusts are shown but do not change the risk.
- **Missing weather is an error,** never Low risk.

## Performance

- The browser downloads the 48-hour corridor once, so the slider never waits for the network.
- Each pixel's position in the forecast grid is computed once per trip. Drawing an hour took 5 ms (median) on a 256 × 256 canvas with the CPU slowed 4×, measured in headless Chromium.
- Run locally against the live APIs, Chicago to Denver at 25-mile checks took 5 s and New York to Los Angeles 13 s. Most of that is TomTom's response time.
- The forecast animation for New York to Los Angeles plays at 60 fps on a laptop with integrated graphics, and at about 58 fps with its CPU slowed 4×. CSS containment keeps each frame from laying out the rest of the page.
- Checkpoints are drawn by WebGL instead of as DOM elements.
- Forecasts are cached for an hour by 0.1° cell, so overlapping routes share data.

## Limitations

- US cities and ZIP codes only, up to 13 days ahead.
- ETAs are driving time and exclude required rest breaks.
- Forecasts come from the nearest 0.1° cell, up to about 5 miles from the road.
- A trip can use at most 350 checkpoint locations to respect Open-Meteo's free limits. Very long trips need 25-mile checks or wider.
- Height and hazardous-cargo limits are not considered.

## How I used AI

I used Claude Code to draft the specification and plan, which I approved, and then to write the code and tests. A separate AI review of the full branch found problems the first pass had missed, including a map popup that opened only on every other click and rain totals that fell just under a risk threshold because of floating-point error. Each has a regression test.
