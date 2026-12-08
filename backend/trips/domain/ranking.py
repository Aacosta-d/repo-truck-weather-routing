"""Route risk totals and the recommendation order."""

from dataclasses import dataclass
from itertools import pairwise

from .risk import Risk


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
    return Ranking([route.id for route in ordered], best.id if passable else None)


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
