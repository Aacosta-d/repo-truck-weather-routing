export const RISKS = ['low', 'moderate', 'high', 'severe', 'no_travel'] as const
export type Risk = (typeof RISKS)[number]

export const INTERVALS = [10, 25, 50] as const
export type Interval = (typeof INTERVALS)[number]

/** [longitude, latitude] */
export type Position = [number, number]

export interface Place {
  name: string
  region: string
  lat: number
  lon: number
  timezone: string
}

export interface TripRequest {
  origin: Place
  destination: Place
  departure_local: string
  load_lb: number
  interval_miles: Interval
}

export interface Checkpoint {
  mile: number
  lat: number
  lon: number
  eta_utc: string
  timezone: string
  risk: Risk
  cause: 'wind' | 'rain' | 'snow' | null
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
}

export interface Route {
  id: string
  rank: number
  distance_miles: number
  duration_minutes: number
  arrival_utc: string
  average_risk: number
  miles_by_risk: Record<Risk, number>
  geometry: Position[]
  checkpoints: Checkpoint[]
}

export interface Trip {
  departure_utc: string
  recommended_route_id: string | null
  recommendation_reason: string | null
  notice: string | null
  routes: Route[]
}

export interface CorridorCell {
  lat: number
  lon: number
  /** Risk 0 (low) to 4 (no travel) for each hour after departure. */
  risk: number[]
}

export interface Corridor {
  hours: string[]
  /** Degrees between neighbouring cells, which lie on a regular grid. */
  spacing: number
  cells: CorridorCell[]
}
