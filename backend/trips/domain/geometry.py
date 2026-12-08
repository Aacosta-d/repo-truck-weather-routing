"""Distances, checkpoints and shape comparison along a road route."""

from bisect import bisect_left
from dataclasses import dataclass
from functools import cached_property
from itertools import accumulate, pairwise
from math import asin, cos, floor, radians, sin, sqrt

LatLon = tuple[float, float]

EARTH_RADIUS_MILES = 3958.8
MIN_FINAL_GAP_MILES = 0.5


@dataclass(frozen=True)
class RoadRoute:
    points: list[LatLon]
    distance_miles: float
    duration_s: float
    progress: list[tuple[float, float]]
    """Known (mile, elapsed seconds) pairs, in order, including both ends."""

    @cached_property
    def miles_along(self) -> list[float]:
        """Distance from the start to each point, measured along the shape."""
        steps = (miles_between(a, b) for a, b in pairwise(self.points))
        return list(accumulate(steps, initial=0.0))


@dataclass(frozen=True, slots=True)
class Stop:
    mile: float
    lat: float
    lon: float
    elapsed_s: float


def miles_between(a: LatLon, b: LatLon) -> float:
    lat_a, lat_b = radians(a[0]), radians(b[0])
    h = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(radians(b[1] - a[1]) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(sqrt(min(1.0, h)))


def sample(route: RoadRoute, interval: float) -> list[Stop]:
    """Place a stop at the start, every `interval` miles, and at the end."""
    miles = [0.0]
    while miles[-1] + interval < route.distance_miles - MIN_FINAL_GAP_MILES:
        miles.append(miles[-1] + interval)
    miles.append(route.distance_miles)

    progress_miles = [mile for mile, _ in route.progress]
    elapsed = [seconds for _, seconds in route.progress]
    return [
        Stop(mile, lat, lon, _interpolate(mile, progress_miles, elapsed))
        for mile, (lat, lon) in zip(miles, points_at(route, miles), strict=True)
    ]


def points_at(route: RoadRoute, miles: list[float]) -> list[LatLon]:
    """Locate distances along the route, scaling its shape to the reported length."""
    along = route.miles_along
    scale = along[-1] / route.distance_miles
    lats, lons = zip(*route.points, strict=True)
    return [
        (_interpolate(mile * scale, along, lats), _interpolate(mile * scale, along, lons))
        for mile in miles
    ]


def overlap(a: RoadRoute, b: RoadRoute) -> float:
    """Return the share of `a` that lies within about a mile of `b`."""
    cells: dict[tuple[int, int], list[LatLon]] = {}
    for point in _evenly_spaced(b, 0.5):
        cells.setdefault(_cell(point), []).append(point)

    points = _evenly_spaced(a, 1)
    return sum(_is_near(point, cells) for point in points) / len(points)


def simplify(points: list[LatLon], max_points: int) -> list[LatLon]:
    """Keep the point that bends the line most in each of `max_points` even groups.

    This is Largest-Triangle-Three-Buckets, which is linear in the number of points.
    """
    if len(points) <= max_points:
        return points
    inner = len(points) - 2
    groups = max_points - 2
    edges = [1 + i * inner // groups for i in range(groups + 1)]
    kept = [points[0]]
    for i, (start, end) in enumerate(pairwise(edges)):
        following = points[end : edges[i + 2]] if i + 2 < len(edges) else points[-1:]
        target = (
            sum(lat for lat, _ in following) / len(following),
            sum(lon for _, lon in following) / len(following),
        )
        previous = kept[-1]
        kept.append(max(points[start:end], key=lambda p: _triangle_area(previous, p, target)))
    return [*kept, points[-1]]


def _interpolate(x: float, xs, ys) -> float:
    i = bisect_left(xs, x)
    if i == 0:
        return ys[0]
    if i == len(xs):
        return ys[-1]
    share = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
    return ys[i - 1] + share * (ys[i] - ys[i - 1])


def _evenly_spaced(route: RoadRoute, gap: float) -> list[LatLon]:
    return points_at(route, [i * gap for i in range(int(route.distance_miles / gap) + 1)])


# At least a mile wide anywhere in the US, so a neighbour is at most one cell away.
_CELL_DEGREES = 0.05


def _cell(point: LatLon) -> tuple[int, int]:
    return floor(point[0] / _CELL_DEGREES), floor(point[1] / _CELL_DEGREES)


def _is_near(point: LatLon, cells: dict[tuple[int, int], list[LatLon]]) -> bool:
    row, column = _cell(point)
    return any(
        miles_between(point, other) <= 1
        for r in (row - 1, row, row + 1)
        for c in (column - 1, column, column + 1)
        for other in cells.get((r, c), ())
    )


def _triangle_area(a: LatLon, b: LatLon, c: LatLon) -> float:
    return abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
