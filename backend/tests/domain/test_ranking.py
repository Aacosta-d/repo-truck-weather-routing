import pytest

from trips.domain.ranking import Criterion, RankInput, RiskSummary, rank, summarize
from trips.domain.risk import Risk


def route(id, no_travel=0.0, severe=0.0, high=0.0, average=0.0, duration=100.0):
    miles = {
        Risk.LOW: 0.0,
        Risk.MODERATE: 0.0,
        Risk.HIGH: high,
        Risk.SEVERE: severe,
        Risk.NO_TRAVEL: no_travel,
    }
    return RankInput(id, RiskSummary(miles, average), duration)


def test_checkpoints_represent_road_to_halfway_points():
    summary = summarize([0, 25, 40], [Risk.LOW, Risk.HIGH, Risk.SEVERE], 40)
    assert summary.miles_by_risk == {
        Risk.LOW: 12.5,
        Risk.MODERATE: 0,
        Risk.HIGH: 20,
        Risk.SEVERE: 7.5,
        Risk.NO_TRAVEL: 0,
    }
    assert summary.average == pytest.approx((20 * 2 + 7.5 * 3) / 40)


@pytest.mark.parametrize(
    ("better", "worse"),
    [
        (route("a", severe=99), route("b", no_travel=1)),
        (route("a", severe=1, high=99), route("b", severe=2)),
        (route("a", high=1, average=2), route("b", high=2, average=1)),
        (route("a", average=0.5, duration=200), route("b", average=0.6, duration=100)),
        (route("a", duration=100), route("b", duration=101)),
    ],
    ids=["no-travel", "severe", "high", "average", "duration"],
)
def test_each_criterion_decides_when_earlier_ones_tie(better, worse):
    result = rank([worse, better])
    assert result.order == ["a", "b"]
    assert result.recommended_id == "a"


def test_no_recommendation_when_every_route_has_no_travel():
    result = rank([route("a", no_travel=5), route("b", no_travel=2)])
    assert result.order == ["b", "a"]
    assert result.recommended_id is None


def test_insignificant_differences_do_not_outrank_travel_time():
    slower = route("slow", severe=10.01, average=1.001, duration=200)
    faster = route("fast", severe=10.02, average=1.002, duration=100)
    assert rank([slower, faster]).recommended_id == "fast"


def test_no_travel_miles_are_never_rounded_away():
    result = rank([route("tiny", no_travel=0.02), route("severe", severe=50)])
    assert result.recommended_id == "severe"


@pytest.mark.parametrize(
    ("other", "expected"),
    [
        (route("b", no_travel=1), Criterion.NO_TRAVEL),
        (route("b", severe=1), Criterion.SEVERE),
        (route("b", high=1), Criterion.HIGH),
        (route("b", average=1), Criterion.AVERAGE),
        (route("b", duration=101), Criterion.DURATION),
    ],
)
def test_reports_the_criterion_that_decided(other, expected):
    assert rank([other, route("a")]).decided_by is expected


def test_single_route_has_no_deciding_criterion():
    assert rank([route("a")]).decided_by is None
