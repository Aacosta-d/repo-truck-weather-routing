import pytest

from trips.domain.geometry import RoadRoute, overlap, sample, simplify

MILES_PER_DEGREE = 69.09


def straight(miles, lat=40.0, progress=None):
    """A due-north route, so latitude converts directly to miles."""
    points = [(lat + miles * i / 100 / MILES_PER_DEGREE, -90.0) for i in range(101)]
    return RoadRoute(points, miles, miles * 60, progress or [(0, 0), (miles, miles * 60)])


@pytest.mark.parametrize(
    ("miles", "expected"),
    [(60, [0, 25, 50, 60]), (50, [0, 25, 50]), (10, [0, 10])],
)
def test_samples_every_interval_and_both_ends(miles, expected):
    assert [stop.mile for stop in sample(straight(miles), 25)] == expected


def test_stop_lies_on_the_route():
    stop = sample(straight(50), 25)[1]
    assert (stop.lat, stop.lon) == pytest.approx((40 + 25 / MILES_PER_DEGREE, -90), abs=0.001)


def test_eta_follows_uneven_progress():
    slow_start = [(0, 0), (25, 3600), (50, 4800)]
    assert [s.elapsed_s for s in sample(straight(50, progress=slow_start), 25)] == [0, 3600, 4800]


def test_overlap_measures_shared_road():
    assert overlap(straight(50), straight(50)) == 1
    assert overlap(straight(50), straight(50, lat=45)) == 0
    assert overlap(straight(100), straight(50)) == pytest.approx(0.5, abs=0.03)


def test_simplify_limits_points_and_keeps_ends():
    points = straight(50).points
    result = simplify(points, 20)
    assert len(result) <= 20
    assert (result[0], result[-1]) == (points[0], points[-1])


def test_simplify_keeps_corners():
    corner = (41.0, -90.0)
    points = [(40 + i / 100, -90.0) for i in range(101)] + [
        (41.0, -90 + i / 100) for i in range(1, 101)
    ]
    assert corner in simplify(points, 10)
