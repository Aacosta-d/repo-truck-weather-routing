import type { Checkpoint, Place, Risk, Route, Trip } from '../api/types'

export const chicago: Place = {
  name: 'Chicago',
  region: 'Illinois',
  lat: 41.85,
  lon: -87.65,
  timezone: 'America/Chicago',
}
export const denver: Place = {
  name: 'Denver',
  region: 'Colorado',
  lat: 39.74,
  lon: -104.98,
  timezone: 'America/Denver',
}

export function checkpoint(mile: number, risk: Risk = 'low'): Checkpoint {
  return {
    mile,
    lat: 40 + mile / 69.1,
    lon: -90,
    eta_utc: '2026-12-10T15:00:00Z',
    timezone: 'America/Denver',
    risk,
    cause: risk === 'low' ? null : 'wind',
    wind_mph: 12,
    gust_mph: 20,
    rain_in_hr: 0,
    snow_in_hr: 0,
  }
}

export function route(id: string, rank: number, risks: Risk[] = ['low', 'low', 'low']): Route {
  return {
    id,
    rank,
    distance_miles: 100,
    duration_minutes: 125,
    arrival_utc: '2026-12-10T15:00:00Z',
    average_risk: 0,
    miles_by_risk: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0 },
    geometry: [
      [-90, 40],
      [-90, 40 + 100 / 69.1],
    ],
    checkpoints: risks.map((risk, i) => checkpoint(i * 50, risk)),
  }
}

export function trip(changes: Partial<Trip> = {}): Trip {
  return {
    departure_utc: '2026-12-10T13:00:00Z',
    recommended_route_id: 'A',
    recommendation_reason: 'It has the fewest Severe miles.',
    notice: null,
    routes: [route('A', 1), route('B', 2), route('C', 3)],
    ...changes,
  }
}
