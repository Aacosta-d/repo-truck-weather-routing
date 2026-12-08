"""Forecasts and US place search from Open-Meteo."""

from bisect import bisect_left
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date, datetime

import httpx
from django.core.cache import cache

from ..domain.geometry import LatLon
from ..domain.risk import Weather
from .errors import ProviderUnavailable
from .us_states import STATE_NAMES

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
HOURLY = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall")
BATCH_SIZE = 100
MAX_PARALLEL_REQUESTS = 5
CACHE_SECONDS = 3600
MAX_PLACES = 6


@dataclass(frozen=True, slots=True)
class Forecast:
    timezone: str
    times: list[float]
    hourly: dict[str, list[float | None]]

    def at(self, when: datetime) -> Weather:
        """Interpolate wind. Precipitation is the total for the hour containing `when`.

        Values are rounded here so risk is assessed on exactly what the driver sees.
        """
        timestamp = when.timestamp()
        after = bisect_left(self.times, timestamp)
        if after == len(self.times) or timestamp < self.times[0]:
            raise ProviderUnavailable("Open-Meteo: time outside forecast")
        before = max(0, after - 1)
        hour = self.times[after] - self.times[before]
        share = (timestamp - self.times[before]) / hour if hour else 0

        def wind(name: str) -> float:
            start, end = self._value(name, before), self._value(name, after)
            return round(start + share * (end - start), 1)

        return Weather(
            wind_mph=wind("wind_speed_10m"),
            gust_mph=wind("wind_gusts_10m"),
            rain_in_hr=round(self._value("rain", after) + self._value("showers", after), 3),
            snow_in_hr=round(self._value("snowfall", after), 3),
        )

    def _value(self, name: str, index: int) -> float:
        value = self.hourly[name][index]
        if value is None:
            raise ProviderUnavailable(f"Open-Meteo: missing {name}")
        return value


def cell(lat: float, lon: float) -> LatLon:
    """Snap to 0.1 degree, close to forecast resolution, so nearby points share data."""
    return round(lat, 1), round(lon, 1)


def _split_state(query: str) -> tuple[str, str]:
    """Split "Dallas, TX", "Dallas, Texas" or "Dallas TX" into city and full state name."""
    name, comma, state = (part.strip() for part in query.partition(","))
    if not comma:
        first, _, last = query.rpartition(" ")
        if first and last.upper() in STATE_NAMES:
            name, state = first.strip(), last
    return name, STATE_NAMES.get(state.upper(), state)


class OpenMeteo:
    def __init__(self, client: httpx.Client):
        self._client = client

    def get_forecasts(
        self, cells: Iterable[LatLon], start: date, end: date
    ) -> dict[LatLon, Forecast]:
        """Return hourly forecasts covering the local days `start` to `end`."""
        keys = {f"forecast:{lat}:{lon}:{start}:{end}": (lat, lon) for lat, lon in cells}
        cached = cache.get_many(keys)
        missing = sorted(keys[key] for key in keys.keys() - cached.keys())
        batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]

        fetched: dict[LatLon, Forecast] = {}
        with ThreadPoolExecutor(MAX_PARALLEL_REQUESTS) as pool:
            for result in pool.map(lambda batch: self._fetch(batch, start, end), batches):
                fetched |= result
        cache.set_many(
            {key: fetched[place] for key, place in keys.items() if place in fetched},
            CACHE_SECONDS,
        )
        return {keys[key]: forecast for key, forecast in cached.items()} | fetched

    def search_places(self, query: str) -> list[dict]:
        """Find US cities by name or ZIP code, optionally followed by a state."""
        name, state = _split_state(query)
        body = self._get(GEOCODING_URL, {"name": name, "count": 100, "countryCode": "US"})
        try:
            return [
                {
                    "name": place["name"],
                    "region": place.get("admin1", ""),
                    "lat": place["latitude"],
                    "lon": place["longitude"],
                    "timezone": place["timezone"],
                }
                for place in body.get("results", [])
                if place.get("admin1", "").lower().startswith(state.lower())
            ][:MAX_PLACES]
        except KeyError as error:
            raise ProviderUnavailable(f"Open-Meteo: missing {error}") from error

    def _fetch(self, cells: list[LatLon], start: date, end: date) -> dict[LatLon, Forecast]:
        body = self._get(
            FORECAST_URL,
            {
                "latitude": ",".join(str(lat) for lat, _ in cells),
                "longitude": ",".join(str(lon) for _, lon in cells),
                "hourly": ",".join(HOURLY),
                "wind_speed_unit": "mph",
                "precipitation_unit": "inch",
                "timeformat": "unixtime",
                "timezone": "auto",
                "start_date": start.isoformat(),
                "end_date": end.isoformat(),
            },
        )
        locations = body if isinstance(body, list) else [body]
        try:
            return {
                place: Forecast(
                    timezone=location["timezone"],
                    times=location["hourly"]["time"],
                    hourly={name: location["hourly"][name] for name in HOURLY},
                )
                for place, location in zip(cells, locations, strict=True)
            }
        except (KeyError, ValueError) as error:
            raise ProviderUnavailable("Open-Meteo: unexpected response") from error

    def _get(self, url: str, params: dict):
        try:
            response = self._client.get(url, params=params)
            if response.is_error:
                # The body says which limit was reached, which the status does not.
                detail = f"{response.status_code} {response.text[:200]}"
                raise ProviderUnavailable(f"Open-Meteo: {detail}")
            return response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise ProviderUnavailable(f"Open-Meteo: {type(error).__name__}") from error
