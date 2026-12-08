import pytest

from trips.domain.risk import Risk, Weather, assess


def weather(wind=0.0, rain=0.0, snow=0.0, gust=0.0):
    return Weather(wind_mph=wind, gust_mph=gust, rain_in_hr=rain, snow_in_hr=snow)


@pytest.mark.parametrize(
    ("wind", "load_lb", "expected"),
    [
        (24.9, 40_000, Risk.LOW),
        (25, 40_000, Risk.MODERATE),
        (34.9, 40_000, Risk.MODERATE),
        (35, 40_000, Risk.HIGH),
        (35, 40_001, Risk.SEVERE),
        (44.9, 40_001, Risk.SEVERE),
        (45, 30_000, Risk.SEVERE),
        (54.9, 30_000, Risk.SEVERE),
        (45, 30_001, Risk.NO_TRAVEL),
        (55, 0, Risk.NO_TRAVEL),
    ],
)
def test_wind_risk_depends_on_load(wind, load_lb, expected):
    assert assess(weather(wind=wind), load_lb).risk is expected


@pytest.mark.parametrize(
    ("rain", "expected"),
    [
        (0.09, Risk.LOW),
        (0.10, Risk.MODERATE),
        (0.25, Risk.HIGH),
        (0.50, Risk.SEVERE),
        (1.00, Risk.SEVERE),
        (1.01, Risk.NO_TRAVEL),
    ],
)
def test_rain_thresholds(rain, expected):
    assert assess(weather(rain=rain), 0).risk is expected


@pytest.mark.parametrize(
    ("snow", "expected"),
    [
        (0.49, Risk.LOW),
        (0.5, Risk.MODERATE),
        (1.0, Risk.HIGH),
        (2.0, Risk.SEVERE),
        (3.0, Risk.SEVERE),
        (3.01, Risk.NO_TRAVEL),
    ],
)
def test_snow_thresholds(snow, expected):
    assert assess(weather(snow=snow), 0).risk is expected


def test_worst_condition_sets_risk_and_cause():
    result = assess(weather(wind=26, rain=0.6), 0)
    assert (result.risk, result.cause) == (Risk.SEVERE, "rain")


def test_low_risk_has_no_cause():
    assert assess(weather(), 0).cause is None


def test_gusts_do_not_change_risk():
    assert assess(weather(wind=10, gust=70), 45_000).risk is Risk.LOW
