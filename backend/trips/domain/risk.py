"""Weather risk rules from the assessment. See docs/spec.md for boundary decisions."""

from dataclasses import dataclass
from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


@dataclass(frozen=True, slots=True)
class Weather:
    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float


@dataclass(frozen=True, slots=True)
class Assessment:
    risk: Risk
    cause: str | None


def assess(weather: Weather, load_lb: int) -> Assessment:
    """Return the worst risk at a point and the condition that causes it."""
    risks = {
        "wind": _wind_risk(weather.wind_mph, load_lb),
        "rain": _precipitation_risk(weather.rain_in_hr, 0.10, 0.25, 0.50, 1.00),
        "snow": _precipitation_risk(weather.snow_in_hr, 0.5, 1.0, 2.0, 3.0),
    }
    cause = max(risks, key=risks.__getitem__)
    risk = risks[cause]
    return Assessment(risk, None if risk is Risk.LOW else cause)


def _wind_risk(mph: float, load_lb: int) -> Risk:
    if mph >= 55:
        return Risk.NO_TRAVEL
    if mph >= 45:
        return Risk.NO_TRAVEL if load_lb > 30_000 else Risk.SEVERE
    if mph >= 35:
        return Risk.SEVERE if load_lb > 40_000 else Risk.HIGH
    if mph >= 25:
        return Risk.MODERATE
    return Risk.LOW


def _precipitation_risk(
    rate: float, moderate: float, high: float, severe: float, severe_max: float
) -> Risk:
    # The table gives No Travel as strictly greater than the Severe maximum.
    if rate > severe_max:
        return Risk.NO_TRAVEL
    if rate >= severe:
        return Risk.SEVERE
    if rate >= high:
        return Risk.HIGH
    if rate >= moderate:
        return Risk.MODERATE
    return Risk.LOW
