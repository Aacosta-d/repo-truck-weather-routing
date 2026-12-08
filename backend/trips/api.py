"""HTTP layer: validation, responses and error format."""

import logging
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

import httpx
from django.conf import settings
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import Throttled, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView, exception_handler

from . import services
from .domain.geometry import simplify
from .domain.ranking import Criterion, Ranking
from .domain.risk import Risk
from .providers.errors import NoRoute, ProviderUnavailable
from .providers.open_meteo import OpenMeteo
from .providers.tomtom import ROUTE_COUNT, TomTomRouter

logger = logging.getLogger(__name__)

MAX_GEOMETRY_POINTS = 2000
MAX_CORRIDOR_POINTS = 1000
DEPARTURE_GRACE = timedelta(minutes=10)

REASONS = {
    Criterion.NO_TRAVEL: "{route}, the next best, has No Travel miles.",
    Criterion.SEVERE: "Fewer Severe miles than {route}, the next best.",
    Criterion.HIGH: "Same Severe miles as {route}, the next best, and fewer High miles.",
    Criterion.AVERAGE: (
        "Same Severe and High miles as {route}, the next best, and lower average risk."
    ),
    Criterion.DURATION: "Same weather risk as {route}, the next best, and faster.",
}


@lru_cache
def get_router() -> TomTomRouter:
    return TomTomRouter(settings.TOMTOM_API_KEY, httpx.Client(timeout=20))


@lru_cache
def get_weather() -> OpenMeteo:
    return OpenMeteo(httpx.Client(timeout=10))


class PlaceSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    region = serializers.CharField(max_length=200, allow_blank=True)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)
    timezone = serializers.CharField(max_length=64)

    def validate_timezone(self, value: str) -> str:
        try:
            ZoneInfo(value)
        except (KeyError, ValueError, OSError):
            raise ValidationError("Choose a place from the list.") from None
        return value


class TripSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure_local = serializers.RegexField(
        r"^\d{4}-\d\d-\d\dT\d\d:\d\d$", error_messages={"invalid": "Enter a date and time."}
    )
    load_lb = serializers.IntegerField(min_value=0, max_value=80_000)
    interval_miles = serializers.ChoiceField(choices=services.INTERVALS)

    def validate(self, data: dict) -> dict:
        origin, destination = data["origin"], data["destination"]
        if _position(origin) == _position(destination):
            raise ValidationError({"destination": "Choose a destination other than the origin."})
        departure = _to_utc(data["departure_local"], ZoneInfo(origin["timezone"]))
        _check_departure(departure, "departure_local")
        return data | {"departure": departure}


class CorridorSerializer(serializers.Serializer):
    points = serializers.ListField(
        child=serializers.ListField(child=serializers.FloatField(), min_length=2, max_length=2),
        min_length=1,
        max_length=MAX_CORRIDOR_POINTS,
    )
    departure_utc = serializers.DateTimeField()
    load_lb = serializers.IntegerField(min_value=0, max_value=80_000)

    def validate_points(self, points: list[list[float]]) -> list[tuple[float, float]]:
        if not all(abs(lon) <= 180 and abs(lat) <= 90 for lon, lat in points):
            raise ValidationError("Points must be [longitude, latitude].")
        return [(lat, lon) for lon, lat in points]

    def validate_departure_utc(self, departure: datetime) -> datetime:
        _check_departure(departure, "departure_utc")
        return departure


class HealthView(APIView):
    throttle_classes = ()

    def get(self, request):
        return Response({"status": "ok"})


class PlacesView(APIView):
    throttle_scope = "places"

    def get(self, request):
        query = request.query_params.get("q", "").strip()[:100]
        return Response(get_weather().search_places(query) if len(query) >= 2 else [])


class TripView(APIView):
    throttle_scope = "trips"

    def post(self, request):
        form = TripSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        plan = services.plan_trip(
            get_router(),
            get_weather(),
            origin=_position(data["origin"]),
            destination=_position(data["destination"]),
            departure=data["departure"],
            load_lb=data["load_lb"],
            interval=data["interval_miles"],
            now=timezone.now(),
        )
        return Response(
            {
                "departure_utc": _iso(data["departure"]),
                "recommended_route_id": plan.ranking.recommended_id,
                "recommendation_reason": _reason(plan.ranking),
                "notice": _route_count_notice(len(plan.routes)),
                "routes": [_route_json(route, i) for i, route in enumerate(plan.routes, 1)],
            }
        )


class CorridorView(APIView):
    throttle_scope = "corridor"

    def post(self, request):
        form = CorridorSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        corridor = services.forecast_corridor(
            get_weather(),
            points=data["points"],
            departure=data["departure_utc"],
            load_lb=data["load_lb"],
            now=timezone.now(),
        )
        return Response(
            {
                "hours": [_iso(hour) for hour in corridor.hours],
                "spacing": corridor.spacing,
                "cells": [
                    {"lat": lat, "lon": lon, "risk": risk} for (lat, lon), risk in corridor.cells
                ],
            }
        )


def handle_error(error: Exception, context: dict) -> Response | None:
    """Return every expected error as {code, message, field}."""
    match error:
        case ValidationError():
            field, message = _first_error(error.detail)
            return _error(400, "invalid_input", message, field)
        case services.BeyondForecast():
            message = "The trip ends after the forecast does. Choose an earlier departure."
            return _error(400, "invalid_input", message, "departure_local")
        case services.TripTooLongForInterval():
            return _error(422, "trip_too_long_for_interval", str(error), "interval_miles")
        case NoRoute():
            return _error(422, "no_route", "No truck route connects these places.")
        case ProviderUnavailable():
            logger.warning("Provider unavailable: %s", error)
            message = "Route or weather data is unavailable right now. Try again in a minute."
            return _error(503, "provider_unavailable", message)
        case Throttled():
            message = "Too many requests. Try again in a minute."
            return _error(429, "too_many_requests", message)
    return exception_handler(error, context)


def _error(status: int, code: str, message: str, field: str | None = None) -> Response:
    return Response({"code": code, "message": message, "field": field}, status=status)


def _first_error(detail) -> tuple[str | None, str]:
    """Return the top-level field and the first message nested under it."""
    field = None
    while isinstance(detail, dict | list):
        if isinstance(detail, dict):
            key, detail = next(iter(detail.items()))
            field = field or str(key)
        else:
            detail = next(item for item in detail if item)
    return (None if field == "non_field_errors" else field), str(detail)


def _position(place: dict) -> tuple[float, float]:
    return place["lat"], place["lon"]


def _to_utc(local: str, zone: ZoneInfo) -> datetime:
    try:
        naive = datetime.fromisoformat(local)
        departure = naive.replace(tzinfo=zone).astimezone(UTC)
    except (ValueError, OverflowError):
        raise ValidationError({"departure_local": "Enter a valid date and time."}) from None
    # A time skipped by daylight saving does not survive the round trip.
    if departure.astimezone(zone).replace(tzinfo=None) != naive:
        raise ValidationError(
            {"departure_local": "Clocks skip this time for daylight saving. Choose another."}
        )
    return departure


def _check_departure(departure: datetime, field: str) -> None:
    now = timezone.now()
    if departure < now - DEPARTURE_GRACE:
        raise ValidationError({field: "Choose a departure time in the future."})
    latest = services.last_forecast_time(now) - timedelta(hours=services.FORECAST_HOURS)
    if departure > min(latest, now + timedelta(days=13)):
        raise ValidationError({field: "Choose a departure within the next 13 days."})


def _reason(ranking: Ranking) -> str | None:
    if ranking.recommended_id is None:
        return None
    if ranking.decided_by is None:
        return "It is the only distinct route."
    return REASONS[ranking.decided_by].format(route=f"Route {ranking.order[1]}")


def _route_count_notice(count: int) -> str | None:
    if count == ROUTE_COUNT:
        return None
    noun = "route" if count == 1 else "routes"
    return f"Only {count} distinct truck {noun} found for this trip."


def _route_json(route: services.PlannedRoute, rank: int) -> dict:
    return {
        "id": route.id,
        "rank": rank,
        "distance_miles": round(route.road.distance_miles, 1),
        "duration_minutes": round(route.road.duration_s / 60),
        "arrival_utc": _iso(route.arrival),
        "average_risk": round(route.summary.average, 2),
        "miles_by_risk": {
            risk.name.lower(): round(miles, 2)
            for risk, miles in route.summary.miles_by_risk.items()
        },
        "geometry": [
            [round(lon, 5), round(lat, 5)]
            for lat, lon in simplify(route.road.points, MAX_GEOMETRY_POINTS)
        ],
        "checkpoints": [_checkpoint_json(checkpoint) for checkpoint in route.checkpoints],
    }


def _checkpoint_json(checkpoint: services.Checkpoint) -> dict:
    stop, weather = checkpoint.stop, checkpoint.weather
    return {
        "mile": round(stop.mile, 1),
        "lat": round(stop.lat, 5),
        "lon": round(stop.lon, 5),
        "eta_utc": _iso(checkpoint.eta),
        "timezone": checkpoint.timezone,
        "risk": Risk(checkpoint.assessment.risk).name.lower(),
        "cause": checkpoint.assessment.cause,
        "wind_mph": weather.wind_mph,
        "gust_mph": weather.gust_mph,
        "rain_in_hr": weather.rain_in_hr,
        "snow_in_hr": weather.snow_in_hr,
    }


def _iso(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
