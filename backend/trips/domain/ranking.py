"""Route risk totals and the recommendation order."""

from dataclasses import dataclass
from enum import IntEnum
from itertools import pairwise

from .risk import Risk


class Criterion(IntEnum):
    """Ranking criteria, most important first."""

    NO_TRAVEL = 0
    SEVERE = 1
    HIGH = 2
    AVERAGE = 3
    DURATION = 4


@dataclass(frozen=True, slots=True)
class RiskSummary:
    miles_by_risk: dict[Risk, float]
    average: float


@dataclass(frozen=True, slots=True)
class RankInput:
    id: str
    summary: RiskSummary
    duration_s: float


@dataclass(frozen=True, slots=True)
class Ranking:
    order: list[str]
    recommended_id: str | None
    decided_by: Criterion | None
    """What separated first place from second, or None without a runner-up."""


def summarize(miles: list[float], risks: list[Risk], total_miles: float) -> RiskSummary:
    """Give each checkpoint the road up to halfway to its neighbours."""
    midpoints = [(a + b) / 2 for a, b in pairwise(miles)]
    edges = [0.0, *midpoints, total_miles]
    miles_by_risk = dict.fromkeys(Risk, 0.0)
    for risk, (start, end) in zip(risks, pairwise(edges), strict=True):
        miles_by_risk[risk] += end - start
    average = sum(risk * length for risk, length in miles_by_risk.items()) / total_miles
    return RiskSummary(miles_by_risk, average)


def rank(routes: list[RankInput]) -> Ranking:
    """Order routes best first. Recommend none when all of them include No Travel miles."""
    ordered = sorted(routes, key=_preference)
    best = ordered[0]
    passable = best.summary.miles_by_risk[Risk.NO_TRAVEL] == 0
    return Ranking(
        order=[route.id for route in ordered],
        recommended_id=best.id if passable else None,
        decided_by=_deciding_criterion(best, ordered[1]) if len(ordered) > 1 else None,
    )


def _deciding_criterion(best: RankInput, runner_up: RankInput) -> Criterion:
    scores = zip(Criterion, _preference(best), _preference(runner_up), strict=True)
    return next((c for c, a, b in scores if a != b), Criterion.DURATION)


def _preference(route: RankInput) -> tuple[float, ...]:
    # Rounding stops meaningless differences from outranking travel time.
    # No Travel is exact: even a short impassable stretch rules a route out.
    return (
        route.summary.miles_by_risk[Risk.NO_TRAVEL],
        _rounded_miles(route, Risk.SEVERE),
        _rounded_miles(route, Risk.HIGH),
        round(route.summary.average, 2),
        route.duration_s,
    )


def _rounded_miles(route: RankInput, risk: Risk) -> float:
    return round(route.summary.miles_by_risk[risk], 1)
