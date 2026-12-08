from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from django.core.cache import cache

from trips.providers.errors import ProviderUnavailable
from trips.providers.open_meteo import OpenMeteo, cell

TEN = datetime(2026, 12, 10, 10, tzinfo=UTC)
START, END = date(2026, 12, 9), date(2026, 12, 13)


@pytest.fixture(autouse=True)
def empty_cache():
    cache.clear()


def location(**overrides):
    hourly = {
        "time": [TEN.timestamp(), TEN.timestamp() + 3600],
        "wind_speed_10m": [20, 30],
        "wind_gusts_10m": [40, 50],
        "rain": [0.1, 0.3],
        "showers": [0.0, 0.2],
        "snowfall": [0.0, 1.5],
    }
    return {"timezone": "America/Chicago", "hourly": hourly | overrides}


def service(body=None, status=200):
    requests = []

    def handle(request):
        requests.append(request)
        count = len(request.url.params["latitude"].split(","))
        one = body or location()
        # Open-Meteo returns an object, not a list, for a single location.
        return httpx.Response(status, json=one if count == 1 else [one] * count)

    client = httpx.Client(transport=httpx.MockTransport(handle))
    return OpenMeteo(client), requests


def forecast(**overrides):
    subject, _ = service(location(**overrides))
    return subject.get_forecasts({(40.0, -90.0)}, START, END)[(40.0, -90.0)]


def test_wind_is_interpolated_between_hours():
    weather = forecast().at(TEN + timedelta(minutes=30))
    assert (weather.wind_mph, weather.gust_mph) == (25, 45)


@pytest.mark.parametrize(("minutes", "rain", "snow"), [(0, 0.1, 0), (30, 0.5, 1.5), (60, 0.5, 1.5)])
def test_precipitation_uses_the_total_for_the_hour_containing_the_eta(minutes, rain, snow):
    weather = forecast().at(TEN + timedelta(minutes=minutes))
    assert (weather.rain_in_hr, weather.snow_in_hr) == (rain, snow)


@pytest.mark.parametrize("minutes", [-1, 61])
def test_time_outside_forecast_is_an_error(minutes):
    with pytest.raises(ProviderUnavailable):
        forecast().at(TEN + timedelta(minutes=minutes))


@pytest.mark.parametrize("field", ["wind_speed_10m", "rain", "showers", "snowfall"])
def test_missing_value_is_an_error(field):
    with pytest.raises(ProviderUnavailable):
        forecast(**{field: [0, None]}).at(TEN + timedelta(minutes=30))


@pytest.mark.parametrize(("rain", "showers"), [(0.01, 0.09), (0.011, 0.089)])
def test_rain_total_has_no_float_noise_at_a_threshold(rain, showers):
    weather = forecast(rain=[rain, 0], showers=[showers, 0]).at(TEN)
    assert weather.rain_in_hr == 0.1


def test_wind_is_rounded_to_the_precision_shown():
    weather = forecast(wind_speed_10m=[24.9, 25.0]).at(TEN + timedelta(minutes=45))
    assert weather.wind_mph == 25.0


def test_forecast_carries_local_timezone():
    assert forecast().timezone == "America/Chicago"


def test_cached_cells_are_not_requested_again():
    subject, requests = service()
    subject.get_forecasts({(40.0, -90.0)}, START, END)
    subject.get_forecasts({(40.0, -90.0), (41.0, -90.0)}, START, END)
    assert [request.url.params["latitude"] for request in requests] == ["40.0", "41.0"]


def test_requests_are_split_into_batches_of_100():
    subject, requests = service()
    cells = {(30 + i / 10, -90.0) for i in range(120)}
    assert set(subject.get_forecasts(cells, START, END)) == cells
    sizes = sorted(len(r.url.params["latitude"].split(",")) for r in requests)
    assert sizes == [20, 100]


def test_rate_limit_is_unavailable():
    subject, _ = service({"reason": "Daily API request limit exceeded."}, status=429)
    with pytest.raises(ProviderUnavailable, match=r"429.*Daily API request limit"):
        subject.get_forecasts({(40.0, -90.0)}, START, END)


def test_cell_snaps_to_tenth_of_a_degree():
    assert cell(41.8781, -87.6298) == (41.9, -87.6)


def test_search_places_maps_results():
    result = {
        "name": "Dallas",
        "admin1": "Texas",
        "latitude": 32.78,
        "longitude": -96.81,
        "timezone": "America/Chicago",
    }
    client = httpx.Client(
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json={"results": [result]}))
    )
    assert OpenMeteo(client).search_places("Dallas") == [
        {
            "name": "Dallas",
            "region": "Texas",
            "lat": 32.78,
            "lon": -96.81,
            "timezone": "America/Chicago",
        }
    ]


@pytest.mark.parametrize(
    "query", ["Springfield, OR", "springfield, oregon", "Springfield, Ore", "Springfield or"]
)
def test_search_accepts_city_and_state(query):
    def handle(request):
        assert request.url.params["name"].lower() == "springfield"
        states = ["Missouri"] * 8 + ["Oregon"]
        place = {"name": "Springfield", "latitude": 1, "longitude": 2, "timezone": "UTC"}
        return httpx.Response(200, json={"results": [place | {"admin1": s} for s in states]})

    client = httpx.Client(transport=httpx.MockTransport(handle))
    assert [p["region"] for p in OpenMeteo(client).search_places(query)] == ["Oregon"]


def test_search_without_matches_is_empty():
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json={})))
    assert OpenMeteo(client).search_places("zzzz") == []
