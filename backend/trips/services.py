"""Trip planning: combine routes, forecasts, risk and ranking."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from .domain.corridor import corridor_cells
from .domain.geometry import LatLon, RoadRoute, Stop, sample
from .domain.ranking import Ranking, RankInput, RiskSummary, rank, summarize
from .domain.risk import Assessment, Weather, assess
from .providers.open_meteo import Forecast, OpenMeteo, cell
from .providers.tomtom import ROUTE_COUNT, TomTomRouter

MAX_CHECKPOINT_CELLS = 350
FORECAST_DAYS_AHEAD = 15
FORECAST_HOURS = 48
INTERVALS = (10, 25, 50)


class TripTooLongForInterval(Exception):
    def __init__(self, interval: int):
        larger = [option for option in INTERVALS if option > interval]
        advice = f"Check every {larger[0]} miles instead." if larger else "Choose a shorter trip."
        super().__init__(f"This trip has too many weather checkpoints. {advice}")


class BeyondForecast(Exception):
    """The trip ends after the last forecast hour."""


@dataclass(frozen=True, slots=True)
class Checkpoint:
    stop: Stop
    eta: datetime
    timezone: str
    weather: Weather
    assessment: Assessment


@dataclass(frozen=True, slots=True)
class PlannedRoute:
    id: str
    road: RoadRoute
    arrival: datetime
    checkpoints: list[Checkpoint]
    summary: RiskSummary


@dataclass(frozen=True, slots=True)
class TripPlan:
    routes: list[PlannedRoute]
    ranking: Ranking


@dataclass(frozen=True, slots=True)
class Corridor:
    hours: list[datetime]
    spacing: float
    cells: list[tuple[LatLon, list[int]]]


def last_forecast_time(now: datetime) -> datetime:
    day = now.astimezone(UTC).date() + timedelta(days=FORECAST_DAYS_AHEAD)
    return datetime.combine(day, time(23), UTC)


def plan_trip(
    router: TomTomRouter,
    weather: OpenMeteo,
    *,
    origin: LatLon,
    destination: LatLon,
    departure: datetime,
    load_lb: int,
    interval: int,
    now: datetime,
) -> TripPlan:
    roads = router.find_routes(origin, destination, departure, load_lb)
    last_arrival = departure + timedelta(seconds=max(road.duration_s for road in roads))
    if last_arrival > last_forecast_time(now):
        raise BeyondForecast

    stops = [sample(road, interval) for road in roads]
    cells = {cell(stop.lat, stop.lon) for route_stops in stops for stop in route_stops}
    if len(cells) > MAX_CHECKPOINT_CELLS:
        raise TripTooLongForInterval(interval)

    forecasts = weather.get_forecasts(cells, *_forecast_days(departure, last_arrival, now))
    routes = [
        _assess_route(id, road, route_stops, forecasts, departure, load_lb)
        for id, road, route_stops in zip("ABC"[:ROUTE_COUNT], roads, stops, strict=False)
    ]
    ranking = rank([RankInput(r.id, r.summary, r.road.duration_s) for r in routes])
    routes.sort(key=lambda route: ranking.order.index(route.id))
    return TripPlan(routes, ranking)


def forecast_corridor(
    weather: OpenMeteo, *, points: list[LatLon], departure: datetime, load_lb: int, now: datetime
) -> Corridor:
    hours = [departure + timedelta(hours=hour) for hour in range(FORECAST_HOURS + 1)]
    cells, spacing = corridor_cells(points)
    forecasts = weather.get_forecasts(cells, *_forecast_days(departure, hours[-1], now))
    return Corridor(
        hours,
        spacing,
        [
            (place, [int(assess(forecast.at(hour), load_lb).risk) for hour in hours])
            for place, forecast in forecasts.items()
        ],
    )


def _assess_route(
    id: str,
    road: RoadRoute,
    stops: list[Stop],
    forecasts: dict[LatLon, Forecast],
    departure: datetime,
    load_lb: int,
) -> PlannedRoute:
    checkpoints = []
    for stop in stops:
        eta = departure + timedelta(seconds=stop.elapsed_s)
        forecast = forecasts[cell(stop.lat, stop.lon)]
        conditions = forecast.at(eta)
        checkpoints.append(
            Checkpoint(stop, eta, forecast.timezone, conditions, assess(conditions, load_lb))
        )
    summary = summarize(
        [stop.mile for stop in stops],
        [checkpoint.assessment.risk for checkpoint in checkpoints],
        road.distance_miles,
    )
    arrival = departure + timedelta(seconds=road.duration_s)
    return PlannedRoute(id, road, arrival, checkpoints, summary)


def _forecast_days(departure: datetime, until: datetime, now: datetime) -> tuple[date, date]:
    # Open-Meteo counts local days, which start after the UTC day across the US,
    # so begin one day early to cover departures just after midnight UTC.
    day = departure.astimezone(UTC).date()
    # End at least three days later so a trip and its heatmap share cached forecasts.
    end = max(day + timedelta(days=3), until.astimezone(UTC).date())
    return day - timedelta(days=1), min(end, last_forecast_time(now).date())
