# Weather-Aware Truck Routing: Specification

A React + Django app that helps a truck driver choose the safest of three routes from weather, load weight, and travel time. Correctness and clarity come before extra features.

## Requirements (from the assessment)

- Input: origin, destination, departure date/time, load weight.
- Generate 3 route options using a routing API.
- Sample weather every 10 / 25 / 50 miles at the truck's estimated arrival time.
- Classify risk, recommend a route, and show all routes, checkpoints, risk levels, ETAs and summaries on a map.
- Show a weather heatmap along the trip corridor with a 0–48 hour forecast slider.
- Deliver a GitHub repository, hosted app, and 5–10 min Loom walkthrough.

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | <25 | 25–34 | 35–44 | 45–54 | ≥55 |
| Rain (in/hr) | <0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00 |
| Snow (in/hr) | <0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | >3.0 |

Load rules: ≥55 mph is No Travel for any load; 45–54 mph with >30,000 lb is No Travel; 35–44 mph with >40,000 lb is Severe.

Route preference: fewest Severe miles, fewest High miles, lowest average risk, shortest travel time.

## Decisions where the assessment is silent

1. **Boundaries:** a shared boundary belongs to the higher level (rain 0.25 is High). Rain 1.00 and snow 3.0 are Severe because No Travel is strictly greater. Wind bands are continuous: 34.9 is Moderate, 35 is High.
2. **Combined conditions:** checkpoint risk is the worst of rain, snow, and load-adjusted wind.
3. **No Travel:** fewest No Travel miles ranks before the four given criteria; otherwise an impassable route with zero Severe miles could win. If every route has No Travel miles, recommend none and say "Do not depart".
4. **Wind:** sustained wind drives the rules. Gusts are displayed only.
5. **Weather at ETA:** forecasts come from the nearest 0.1 degree cell; wind is linearly interpolated between hours. Precipitation is a preceding-hour total, so use the bucket ending at or after the ETA. Rain is `rain + showers`.
6. **Risk miles:** each checkpoint represents the road up to halfway to its neighbours, so miles by level sum to route length. Average risk is mile-weighted, Low = 0 to No Travel = 4.
7. **Missing weather is an error, never Low risk.**
8. **ETAs** are driving time only; mandatory rest breaks are excluded and the UI says so.
9. **Scope:** US cities and ZIP codes. Departure is in the origin's local time, from now to 13 days ahead. Load is 0–80,000 lb.
10. **Slider:** hour 0 is the departure time. The heatmap shows load-adjusted risk.
11. **Fewer than three routes:** request alternatives, then try via points. If three distinct routes still do not exist, show those found with a notice. Never duplicate a route.

## External services

- **TomTom Routing** (server-side key): truck profile and alternatives. The public Valhalla server was tested and rejected: it refuses trips over 1,500 km and allows one request per second.
- **Open-Meteo** forecast and geocoding: no key; geocoding also returns the time zone. Free tier is non-commercial, under 600 calls/minute and 10,000/day. We assume every location counts as one call.
- **OpenFreeMap** tiles through MapLibre: no key.
