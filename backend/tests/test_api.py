from datetime import UTC, datetime, timedelta

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from trips import api
from trips.domain.geometry import RoadRoute
from trips.domain.risk import Weather
from trips.providers.errors import NoRoute, ProviderUnavailable

NOW = datetime(2027, 3, 10, 12, tzinfo=UTC)
DALLAS = {"name": "Dallas", "region": "Texas", "lat": 32.78, "lon": -96.8}
DALLAS["timezone"] = "America/Chicago"
HOUSTON = DALLAS | {"name": "Houston", "lat": 29.76, "lon": -95.37}
TRIP = {
    "origin": DALLAS,
    "destination": HOUSTON,
    "departure_local": "2027-03-11T08:00",
    "load_lb": 42_000,
    "interval_miles": 50,
}
CALM = Weather(5, 10, 0, 0)


class FakeForecast:
    timezone = "America/Chicago"

    def __init__(self, at):
        self.at = at


class FakeWeather:
    """Answers with `weather(cell, time)`."""

    def __init__(self, weather):
        self.weather = weather

    def get_forecasts(self, cells, start, end):
        return {c: FakeForecast(lambda when, c=c: self.weather(c, when)) for c in cells}


class FakeRouter:
    def __init__(self, routes):
        self.routes = routes

    def find_routes(self, *_):
        return self.routes


def road(lon, hours=2.0, miles=140.0):
    points = [(30 + i / 50, lon) for i in range(101)]
    return RoadRoute(points, miles, hours * 3600, [(0, 0), (miles, hours * 3600)])


def fail_with(error):
    def fail(*_):
        raise error

    return fail


@pytest.fixture
def setup(monkeypatch):
    cache.clear()
    monkeypatch.setattr("django.utils.timezone.now", lambda: NOW)

    def install(weather=lambda cell, when: CALM, routes=None):
        router = FakeRouter(routes or [road(-96), road(-95, 2.1), road(-94, 2.2)])
        monkeypatch.setattr(api, "get_router", lambda: router)
        monkeypatch.setattr(api, "get_weather", lambda: FakeWeather(weather))
        return router

    install()
    return install


def post(path="/api/trips", **changes):
    return APIClient().post(path, TRIP | changes, format="json")


def test_trip_response_matches_contract(setup):
    response = post()
    body = response.json()
    assert response.status_code == 200
    assert body["departure_utc"] == "2027-03-11T14:00:00Z"
    assert body["recommended_route_id"] == "A"
    assert (
        body["recommendation_reason"] == "Same weather risk as Route B, the next best, and faster."
    )
    assert body["notice"] is None
    route = body["routes"][0]
    assert (route["rank"], route["distance_miles"], route["duration_minutes"]) == (1, 140.0, 120)
    assert route["arrival_utc"] == "2027-03-11T16:00:00Z"
    assert sum(route["miles_by_risk"].values()) == pytest.approx(140, abs=0.1)
    assert route["geometry"][0] == [-96, 30]
    assert [c["mile"] for c in route["checkpoints"]] == [0, 50, 100, 140]
    assert route["checkpoints"][0] == {
        "mile": 0,
        "lat": 30,
        "lon": -96,
        "eta_utc": "2027-03-11T14:00:00Z",
        "timezone": "America/Chicago",
        "risk": "low",
        "cause": None,
        "wind_mph": 5,
        "gust_mph": 10,
        "rain_in_hr": 0,
        "snow_in_hr": 0,
    }


def test_each_checkpoint_uses_weather_at_its_own_eta(setup):
    storm_starts = datetime(2027, 3, 11, 15, tzinfo=UTC)
    setup(lambda cell, when: Weather(5, 5, 0.3 if when >= storm_starts else 0, 0))
    risks = [c["risk"] for c in post().json()["routes"][0]["checkpoints"]]
    assert risks == ["low", "low", "high", "high"]


def test_safer_route_is_ranked_before_faster_route(setup):
    setup(lambda cell, when: Weather(36 if cell[1] == -96 else 5, 40, 0, 0))
    body = post().json()
    assert [r["id"] for r in body["routes"]] == ["B", "C", "A"]
    assert body["recommended_route_id"] == "B"


def test_nothing_is_recommended_when_every_route_is_impassable(setup):
    setup(lambda cell, when: Weather(60, 70, 0, 0))
    body = post().json()
    assert (body["recommended_route_id"], body["recommendation_reason"]) == (None, None)


def test_reason_compares_with_the_next_best_route_only(setup):
    setup(
        lambda cell, when: Weather(45 if cell[1] == -94 else 5, 50, 0, 0),
        routes=[road(-96, 2.5), road(-95, 2.7), road(-94, 2)],
    )
    body = post(load_lb=0).json()
    assert body["recommended_route_id"] == "A"
    assert body["recommendation_reason"].startswith("Same weather risk as Route B")


def test_forecast_window_covers_the_longest_route(setup, monkeypatch):
    windows = []
    setup(routes=[road(-96, hours=90)])
    weather = api.get_weather()
    fetch = weather.get_forecasts
    weather.get_forecasts = lambda cells, start, end: (
        windows.append((start, end)) or fetch(cells, start, end)
    )
    monkeypatch.setattr(api, "get_weather", lambda: weather)
    assert post().status_code == 200
    assert str(windows[0][1]) == "2027-03-15"


def test_fewer_than_three_routes_adds_a_notice(setup):
    setup(routes=[road(-96)])
    assert "1 distinct" in post().json()["notice"]


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"destination": DALLAS}, "destination"),
        ({"load_lb": -1}, "load_lb"),
        ({"load_lb": 80_001}, "load_lb"),
        ({"interval_miles": 20}, "interval_miles"),
        ({"departure_local": "2027-03-09T08:00"}, "departure_local"),
        ({"departure_local": "2027-03-24T08:00"}, "departure_local"),
        ({"departure_local": "2027-03-14T02:30"}, "departure_local"),
        ({"origin": DALLAS | {"timezone": "Mars/Base"}}, "origin"),
        ({"origin": DALLAS | {"timezone": "../etc"}}, "origin"),
    ],
)
def test_invalid_input_names_the_field(setup, changes, field):
    response = post(**changes)
    assert response.status_code == 400
    assert response.json()["code"] == "invalid_input"
    assert response.json()["field"] == field
    assert response.json()["message"]


def test_arrival_beyond_the_forecast_is_rejected(setup):
    setup(routes=[road(-96, hours=72)])
    response = post(departure_local="2027-03-23T06:00")
    assert (response.status_code, response.json()["field"]) == (400, "departure_local")


def test_too_many_checkpoints_suggests_next_interval(setup):
    points = [(30 + i / 100, -96.0) for i in range(4001)]
    setup(routes=[RoadRoute(points, 4000, 3600, [(0, 0), (4000, 3600)])])
    response = post(interval_miles=10)
    assert response.status_code == 422
    assert response.json()["code"] == "trip_too_long_for_interval"
    assert "25 miles" in response.json()["message"]


def test_provider_failure_is_retryable(setup):
    router = setup()
    router.find_routes = fail_with(ProviderUnavailable("TomTom"))
    response = post()
    assert (response.status_code, response.json()["code"]) == (503, "provider_unavailable")


def test_no_route(setup):
    router = setup()
    router.find_routes = fail_with(NoRoute())
    response = post()
    assert (response.status_code, response.json()["code"]) == (422, "no_route")


def corridor(**changes):
    body = {
        "points": [[-96, 30], [-96, 30.5]],
        "departure_utc": "2027-03-11T14:00:00Z",
        "load_lb": 42_000,
    }
    return APIClient().post("/api/corridor", body | changes, format="json")


def test_corridor_has_load_adjusted_risk_for_49_hours(setup):
    start = datetime(2027, 3, 11, 14, tzinfo=UTC)
    windy_from = start + timedelta(hours=48)
    setup(lambda cell, when: Weather(36 if when >= windy_from else 5, 40, 0, 0))
    body = corridor().json()
    assert (body["hours"][0], body["hours"][48]) == ("2027-03-11T14:00:00Z", "2027-03-13T14:00:00Z")
    assert body["cells"]
    assert body["spacing"] == 0.25
    assert all(cell["risk"] == [0] * 48 + [3] for cell in body["cells"])


@pytest.mark.parametrize("points", [[], [[-96, 30]] * 1001, [[-96, 300]], [[-96]], "x"])
def test_corridor_rejects_bad_points(setup, points):
    response = corridor(points=points)
    assert (response.status_code, response.json()["field"]) == (400, "points")


def test_health():
    assert APIClient().get("/api/health").json() == {"status": "ok"}


def test_short_place_search_is_empty(setup):
    assert APIClient().get("/api/places?q=a").json() == []


def test_requests_are_throttled_in_the_error_format(setup):
    responses = [post(load_lb=-1) for _ in range(21)]
    assert responses[-1].status_code == 429
    assert responses[-1].json()["code"] == "too_many_requests"
