import type { Corridor, Place, Trip, TripRequest } from './types'

const BASE_URL: string = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  readonly field: string | null
  /** Whether sending the same request again might work. */
  readonly retryable: boolean

  constructor(message: string, field: string | null = null, retryable = true) {
    super(message)
    this.field = field
    this.retryable = retryable
  }
}

async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BASE_URL}/api${path}`, {
      signal,
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new ApiError('Could not reach the server. Check your connection and try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    const retryable = response.status === 429 || response.status >= 500
    throw new ApiError(data?.message ?? 'Something went wrong.', data?.field, retryable)
  }
  return data
}

export const getHealth = (signal: AbortSignal) => request<{ status: string }>('/health', signal)

export const searchPlaces = (query: string, signal: AbortSignal) =>
  request<Place[]>(`/places?q=${encodeURIComponent(query)}`, signal)

export const planTrip = (trip: TripRequest, signal: AbortSignal) =>
  request<Trip>('/trips', signal, trip)

export const getCorridor = (trip: Trip, loadLb: number, signal: AbortSignal) => {
  const checkpoints = trip.routes.flatMap((route) => route.checkpoints)
  return request<Corridor>('/corridor', signal, {
    points: checkpoints.map(({ lon, lat }) => [lon, lat]),
    departure_utc: trip.departure_utc,
    load_lb: loadLb,
  })
}
