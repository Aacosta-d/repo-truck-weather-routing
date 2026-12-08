"""Truck routes from the TomTom Routing API."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from math import cos, radians

import httpx

from ..domain.geometry import LatLon, RoadRoute, miles_between, overlap, points_at
from .errors import NoRoute, ProviderUnavailable

URL = "https://api.tomtom.com/routing/1/calculateRoute/{stops}/json"
METERS_PER_MILE = 1609.344
KG_PER_LB = 0.45359237

ROUTE_COUNT = 3
EMPTY_TRUCK_LB = 35_000
MAX_GROSS_LB = 80_000
MAX_SPEED_KMH = 105  # 65 mph

MAX_OVERLAP = 0.85
MAX_OVERLAP_LAST_RESORT = 0.98
MAX_TIME_RATIO = 1.6
VIA_OFFSETS = (0.12, 0.20)  # share of the straight-line distance, tried on both sides
VIA_RADIUS = 0.05  # same unit
MAX_VIA_RADIUS_METERS = 50_000


class TomTomRouter:
    def __init__(self, api_key: str, client: httpx.Client):
        self._api_key = api_key
        self._client = client

    def find_routes(
        self, origin: LatLon, destination: LatLon, departure: datetime, load_lb: int
    ) -> list[RoadRoute]:
        """Return up to three distinct routes, starting with TomTom's fastest."""
        params = self._params(departure, load_lb)
        alternatives = self._request(
            [_stop(origin), _stop(destination)], params | {"maxAlternatives": ROUTE_COUNT - 1}
        )
        if not alternatives or alternatives[0].distance_miles == 0:
            raise NoRoute
        routes: list[RoadRoute] = []
        _add_distinct(routes, alternatives, MAX_OVERLAP)

        for offset in VIA_OFFSETS:
            if len(routes) == ROUTE_COUNT:
                break
            vias = [_via_point(routes[0], side * offset) for side in (1, -1)]
            _add_distinct(
                routes, self._routes_through(origin, vias, destination, params), MAX_OVERLAP
            )

        _add_distinct(routes, alternatives, MAX_OVERLAP_LAST_RESORT)
        return routes

    def _routes_through(
        self, origin: LatLon, vias: list[LatLon], destination: LatLon, params: dict
    ) -> list[RoadRoute]:
        """Request one route per via point. A failed detour is skipped, not fatal."""

        radius = min(
            round(miles_between(origin, destination) * VIA_RADIUS * METERS_PER_MILE),
            MAX_VIA_RADIUS_METERS,
        )

        def request(via: LatLon) -> list[RoadRoute]:
            try:
                return self._request(
                    [_stop(origin), f"circle({_stop(via)},{radius})", _stop(destination)], params
                )
            except (NoRoute, ProviderUnavailable):
                return []

        with ThreadPoolExecutor(len(vias)) as pool:
            return [route for found in pool.map(request, vias) for route in found]

    def _params(self, departure: datetime, load_lb: int) -> dict:
        gross_lb = min(load_lb + EMPTY_TRUCK_LB, MAX_GROSS_LB)
        params = {
            "key": self._api_key,
            "travelMode": "truck",
            "vehicleCommercial": "true",
            "vehicleWeight": round(gross_lb * KG_PER_LB),
            "vehicleMaxSpeed": MAX_SPEED_KMH,
            "avoid": "borderCrossings",
            "instructionsType": "coded",
        }
        # TomTom rejects past times and treats a missing one as "now".
        if departure > datetime.now(UTC):
            params["departAt"] = departure.strftime("%Y-%m-%dT%H:%M:%SZ")
        return params

    def _request(self, stops: list[str], params: dict) -> list[RoadRoute]:
        try:
            response = self._client.get(URL.format(stops=":".join(stops)), params=params)
            body = response.json() if response.status_code in (200, 400) else {}
            if response.status_code == 400 and _is_no_route(body):
                raise NoRoute
            response.raise_for_status()
            return [_parse(route) for route in body["routes"]]
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as error:
            # `from None` keeps the API key, which is part of the URL, out of logs.
            raise ProviderUnavailable(f"TomTom: {type(error).__name__}") from None


def _stop(point: LatLon) -> str:
    return f"{point[0]:.6f},{point[1]:.6f}"


def _is_no_route(body: dict) -> bool:
    code = body.get("detailedError", {}).get("code", "")
    return code in {"NO_ROUTE_FOUND", "MAP_MATCHING_FAILURE"}


def _parse(route: dict) -> RoadRoute:
    distance = route["summary"]["lengthInMeters"] / METERS_PER_MILE
    duration = route["summary"]["travelTimeInSeconds"]
    timed = {0.0: 0.0}
    for instruction in route["guidance"]["instructions"]:
        timed[instruction["routeOffsetInMeters"] / METERS_PER_MILE] = instruction[
            "travelTimeInSeconds"
        ]
    timed[distance] = duration
    return RoadRoute(
        points=[(p["latitude"], p["longitude"]) for leg in route["legs"] for p in leg["points"]],
        distance_miles=distance,
        duration_s=duration,
        progress=sorted(timed.items()),
    )


def _add_distinct(routes: list[RoadRoute], candidates: list[RoadRoute], max_overlap: float) -> None:
    for candidate in candidates:
        if len(routes) == ROUTE_COUNT:
            return
        if routes and candidate.duration_s > routes[0].duration_s * MAX_TIME_RATIO:
            continue
        if all(overlap(candidate, route) <= max_overlap for route in routes):
            routes.append(candidate)


def _via_point(route: RoadRoute, offset: float) -> LatLon:
    """Step sideways from the route's midpoint, perpendicular to the trip."""
    (lat_a, lon_a), (lat_b, lon_b) = route.points[0], route.points[-1]
    [(lat, lon)] = points_at(route, [route.distance_miles / 2])
    shrink = cos(radians(lat))
    north, east = lat_b - lat_a, (lon_b - lon_a) * shrink
    return lat + offset * east, lon - offset * north / shrink
