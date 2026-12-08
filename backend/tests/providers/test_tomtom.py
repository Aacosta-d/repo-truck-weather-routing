from datetime import UTC, datetime, timedelta

import httpx
import pytest

from trips.providers.errors import NoRoute, ProviderUnavailable
from trips.providers.tomtom import TomTomRouter

A, B = (40.0, -90.0), (42.0, -90.0)
DEPARTURE = datetime.now(UTC) + timedelta(days=1)


def api_route(lon, seconds=8000, meters=230_000):
    """A route from A to B that bows out to `lon`, in TomTom's response shape."""
    points = [A, (40.2, lon), (41.8, lon), B]
    return {
        "summary": {"lengthInMeters": meters, "travelTimeInSeconds": seconds},
        "legs": [{"points": [{"latitude": lat, "longitude": lon} for lat, lon in points]}],
        "guidance": {
            "instructions": [
                {"routeOffsetInMeters": 0, "travelTimeInSeconds": 0},
                {"routeOffsetInMeters": meters // 2, "travelTimeInSeconds": seconds * 3 // 4},
                {"routeOffsetInMeters": meters, "travelTimeInSeconds": seconds},
            ]
        },
    }


def router(direct, via=None):
    """Answer direct requests with `direct` and via-point requests with `via(lon)`."""
    requests = []

    def handle(request):
        requests.append(request)
        stops = request.url.path.split("/")[4].split(":")
        if len(stops) == 2:
            return httpx.Response(200, json={"routes": direct})
        found = via(float(stops[1].split(",")[1])) if via else None
        return httpx.Response(200, json={"routes": [found] if found else []})

    client = httpx.Client(transport=httpx.MockTransport(handle))
    return TomTomRouter("key", client), requests


def find(subject, load_lb=10_000):
    return subject.find_routes(A, B, DEPARTURE, load_lb)


def test_uses_three_distinct_alternatives_without_via_requests():
    subject, requests = router([api_route(-90), api_route(-90.5), api_route(-89.5)])
    assert len(find(subject)) == 3
    assert len(requests) == 1


def test_reads_distance_duration_and_timed_progress():
    subject, _ = router([api_route(-90), api_route(-90.5), api_route(-89.5)])
    route = find(subject)[0]
    assert route.distance_miles == pytest.approx(142.9, abs=0.1)
    assert route.duration_s == 8000
    assert route.progress[1] == (pytest.approx(71.5, abs=0.1), 6000)


@pytest.mark.parametrize(("load_lb", "gross_kg"), [(10_000, 20_412), (80_000, 36_287)])
def test_sends_gross_truck_weight_capped_at_legal_limit(load_lb, gross_kg):
    subject, requests = router([api_route(-90), api_route(-90.5), api_route(-89.5)])
    find(subject, load_lb)
    params = requests[0].url.params
    assert params["travelMode"] == "truck"
    assert params["avoid"] == "borderCrossings"
    assert int(params["vehicleWeight"]) == gross_kg


def test_fills_missing_routes_through_via_points():
    subject, _ = router([api_route(-90)], via=api_route)
    routes = find(subject)
    assert len({route.points[1][1] for route in routes}) == 3


def test_via_points_are_areas_to_pass_through_not_exact_stops():
    subject, requests = router([api_route(-90)], via=api_route)
    find(subject)
    via = requests[1].url.path.split(":")[1]
    assert via.startswith("circle(")
    # 5% of the 138 miles from A to B, in meters.
    assert int(via.rstrip(")").split(",")[2]) == pytest.approx(11_120, abs=20)


def test_rejects_slow_and_overlapping_via_routes():
    slow, _ = router([api_route(-90)], via=lambda lon: api_route(lon, seconds=12_900))
    same, _ = router([api_route(-90)], via=lambda lon: api_route(-90))
    assert len(find(slow)) == 1
    assert len(find(same)) == 1


@pytest.mark.parametrize("status", [403, 429, 500])
def test_provider_errors_are_unavailable(status):
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(status)))
    with pytest.raises(ProviderUnavailable):
        find(TomTomRouter("key", client))


def test_timeout_is_unavailable():
    def time_out(request):
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(ProviderUnavailable):
        find(TomTomRouter("key", httpx.Client(transport=httpx.MockTransport(time_out))))


def test_failed_via_request_keeps_the_routes_already_found():
    def handle(request):
        if request.url.path.count(":") == 1:
            return httpx.Response(200, json={"routes": [api_route(-90)]})
        return httpx.Response(429)

    client = httpx.Client(transport=httpx.MockTransport(handle))
    assert len(find(TomTomRouter("key", client))) == 1


def test_zero_length_route_is_no_route():
    subject, _ = router([api_route(-90, seconds=0, meters=0)])
    with pytest.raises(NoRoute):
        find(subject)


def test_no_road_between_places():
    body = {"detailedError": {"code": "NO_ROUTE_FOUND"}}
    client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(400, json=body)))
    with pytest.raises(NoRoute):
        find(TomTomRouter("key", client))
