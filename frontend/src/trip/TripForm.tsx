import { useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { INTERVALS, type Interval, type Place, type TripRequest } from '../api/types'
import { PlaceField } from './PlaceField'

interface Props {
  busy: boolean
  serverError: { field: string; message: string } | null
  onSubmit: (trip: TripRequest) => void
}

type Errors = Partial<Record<string, string>>

const MAX_LOAD_LB = 80_000

export function TripForm({ busy, serverError, onSubmit }: Props) {
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destination, setDestination] = useState<Place | null>(null)
  const [departure, setDeparture] = useState(() => nextHour())
  const [departureEdited, setDepartureEdited] = useState(false)
  const [load, setLoad] = useState('40000')
  const [interval, setInterval] = useState<Interval>(25)
  const [errors, setErrors] = useState<Errors>({})

  const shown: Errors = serverError
    ? { [serverError.field]: serverError.message, ...errors }
    : errors

  function chooseOrigin(place: Place | null) {
    setOrigin(place)
    if (place && !departureEdited) setDeparture(nextHour(place.timezone))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const loadLb = Number(load)
    const found: Errors = {}
    if (!origin) found.origin = 'Choose a city from the list.'
    if (!destination) found.destination = 'Choose a city from the list.'
    if (!departure) found.departure_local = 'Enter a date and time.'
    if (!load || !Number.isInteger(loadLb) || loadLb < 0 || loadLb > MAX_LOAD_LB) {
      found.load_lb = 'Enter a whole number from 0 to 80,000.'
    }
    // Render the errors first so the invalid fields can be found and focused.
    flushSync(() => setErrors(found))
    if (!origin || !destination || Object.keys(found).length > 0) {
      event.currentTarget.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
      return
    }
    onSubmit({
      origin,
      destination,
      departure_local: departure,
      load_lb: loadLb,
      interval_miles: interval,
    })
  }

  return (
    <form className="trip-form" onSubmit={handleSubmit} noValidate>
      <PlaceField label="Origin" place={origin} error={shown.origin} onChange={chooseOrigin} />
      <PlaceField
        label="Destination"
        place={destination}
        error={shown.destination}
        onChange={setDestination}
      />
      <div className="field-row">
        <div className="field">
          <label htmlFor="departure">
            Departure <span>origin time</span>
          </label>
          <input
            id="departure"
            type="datetime-local"
            value={departure}
            aria-invalid={Boolean(shown.departure_local)}
            aria-describedby={shown.departure_local ? 'departure-error' : undefined}
            onChange={(event) => {
              setDeparture(event.target.value)
              setDepartureEdited(true)
            }}
          />
          {shown.departure_local && (
            <p id="departure-error" className="field-error" role="alert">
              {shown.departure_local}
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor="load">
            Load weight <span>lb</span>
          </label>
          <input
            id="load"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_LOAD_LB}
            value={load}
            aria-invalid={Boolean(shown.load_lb)}
            aria-describedby={shown.load_lb ? 'load-error' : undefined}
            onChange={(event) => setLoad(event.target.value)}
          />
          {shown.load_lb && (
            <p id="load-error" className="field-error" role="alert">
              {shown.load_lb}
            </p>
          )}
        </div>
      </div>
      <fieldset
        className="interval"
        aria-describedby={shown.interval_miles ? 'interval-error' : undefined}
      >
        <legend>Check weather every</legend>
        {INTERVALS.map((miles) => (
          <label key={miles}>
            <input
              type="radio"
              name="interval"
              checked={interval === miles}
              onChange={() => setInterval(miles)}
            />
            <span>{miles} mi</span>
          </label>
        ))}
      </fieldset>
      {shown.interval_miles && (
        <p id="interval-error" className="field-error" role="alert">
          {shown.interval_miles}
        </p>
      )}
      <button type="submit" className="primary">
        {busy ? 'Comparing routes…' : 'Compare routes'}
      </button>
    </form>
  )
}

/** The next full hour as a datetime-local value, in the browser's zone by default. */
function nextHour(timeZone?: string) {
  const hour = 3_600_000
  const time = Math.floor(Date.now() / hour + 1) * hour
  // Swedish dates are written YYYY-MM-DD HH:MM.
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone })
    .format(time)
    .replace(' ', 'T')
}
