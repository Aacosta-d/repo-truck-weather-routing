import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, getCorridor, getHealth, planTrip } from './api/client'
import { RISKS, type Route, type TripRequest } from './api/types'
import { ForecastSlider } from './map/ForecastSlider'
import { MapBoundary } from './map/MapBoundary'
import type { RouteMapHandle } from './map/RouteMap'
import { riskColor, riskLabel } from './risk'
import { CheckpointTable } from './trip/CheckpointTable'
import { RouteList } from './trip/RouteList'
import { TripForm } from './trip/TripForm'

const RouteMap = lazy(() => import('./map/RouteMap'))

const NO_ROUTES: Route[] = []
const SLOW_START_MS = 3000

// A plan is a snapshot of one request: never refetch it behind the user's back.
const once = {
  retry: false,
  staleTime: Infinity,
  gcTime: 0,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  networkMode: 'always',
} as const

export default function App() {
  const map = useRef<RouteMapHandle>(null)
  const [submission, setSubmission] = useState<{ id: number; trip: TripRequest } | null>(null)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const serverIsSlow = useSlowServer()

  // Keying by submission cancels the previous request and ignores its response.
  const plan = useQuery({
    queryKey: ['trip', submission?.id],
    queryFn: ({ signal }) => {
      if (!submission) throw new Error('No trip submitted')
      return planTrip(submission.trip, signal)
    },
    enabled: submission !== null,
    ...once,
  })
  const trip = plan.data
  const corridor = useQuery({
    queryKey: ['corridor', submission?.id],
    queryFn: ({ signal }) => {
      if (!submission || !trip) throw new Error('No trip planned')
      return getCorridor(trip, submission.trip.load_lb, signal)
    },
    enabled: trip !== undefined,
    ...once,
  })

  const showHour = useCallback((hour: number) => map.current?.showHour(hour), [])

  function submit(request: TripRequest) {
    setChosenId(null)
    setSubmission((previous) => ({ id: (previous?.id ?? 0) + 1, trip: request }))
  }

  const routes = trip?.routes ?? NO_ROUTES
  const selected = routes.find((route) => route.id === chosenId) ?? routes[0]
  const error = plan.error
  const field = error instanceof ApiError ? error.field : null
  // Stable between renders, so the form can tell a new error from one already corrected.
  const serverError = useMemo(
    () => (error && field ? { field, message: error.message } : null),
    [error, field],
  )

  return (
    <div className="app">
      <aside>
        <header>
          <h1>Truck Weather Routing</h1>
          <p>Find the safest route for your load and departure.</p>
        </header>
        <TripForm
          busy={plan.isFetching}
          serverError={serverError}
          onSubmit={submit}
        />
        <div aria-live="polite">
          {serverIsSlow && <p className="note">Waking up the server. This can take a minute.</p>}
          {plan.isFetching && (
            <p className="note loading">Finding routes and checking the forecast at each ETA.</p>
          )}
        </div>
        {error && !field && !plan.isFetching && (
          <div className="alert" role="alert">
            <p>{error.message}</p>
            {!(error instanceof ApiError && !error.retryable) && (
              <button type="button" onClick={() => void plan.refetch()}>
                Try again
              </button>
            )}
          </div>
        )}
        {submission && trip && selected && (
          <>
            <RouteList
              trip={trip}
              request={submission.trip}
              selectedId={selected.id}
              onSelect={setChosenId}
            />
            <CheckpointTable route={selected} />
          </>
        )}
      </aside>
      <main>
        <MapBoundary>
          <Suspense fallback={<div className="map" />}>
            <RouteMap
              ref={map}
              routes={routes}
              selectedId={selected?.id ?? null}
              corridor={corridor.data ?? null}
              onSelect={setChosenId}
            />
          </Suspense>
        </MapBoundary>
        <div className="forecast">
          <div className="forecast-heading">
            <h2>Weather risk for 48 hours after departure</h2>
            <ul className="legend" aria-label="Weather risk">
              {RISKS.map((risk) => (
                <li key={risk}>
                  <i style={{ background: riskColor[risk] }} />
                  {riskLabel[risk]}
                </li>
              ))}
            </ul>
          </div>
          {submission && trip && corridor.data && (
            <ForecastSlider
              key={submission.id}
              departureUtc={trip.departure_utc}
              timezone={submission.trip.origin.timezone}
              onHour={showHour}
            />
          )}
          {!trip && <p className="note">The 48-hour forecast appears here with your routes.</p>}
          {corridor.isLoading && <p className="note">Loading the 48-hour forecast.</p>}
          {corridor.isError && (
            <p className="note">
              The forecast map is unavailable.{' '}
              <button type="button" onClick={() => void corridor.refetch()}>
                Retry forecast
              </button>
            </p>
          )}
        </div>
      </main>
    </div>
  )
}

/** Wake a sleeping free-tier server on load, and report when that takes a while. */
function useSlowServer() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => getHealth(signal),
    staleTime: Infinity,
  })
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), SLOW_START_MS)
    return () => clearTimeout(timer)
  }, [])
  return waited && health.isPending
}
