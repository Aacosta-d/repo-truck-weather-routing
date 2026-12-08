import { RISKS, type Route, type Trip } from '../api/types'
import { formatDuration, formatMiles, formatTime } from '../format'
import { riskColor, riskLabel } from '../risk'
import { riskSegments } from './segments'

interface Props {
  trip: Trip
  selectedId: string
  onSelect: (id: string) => void
}

export function RouteList({ trip, selectedId, onSelect }: Props) {
  const longest = Math.max(...trip.routes.map((route) => route.distance_miles))
  return (
    <section aria-labelledby="routes-heading">
      <h2 id="routes-heading">Routes, safest first</h2>
      {trip.recommended_route_id === null && (
        <div className="alert" role="alert">
          <strong>Do not depart</strong>
          <p>Every route crosses No Travel conditions. Try a later departure.</p>
        </div>
      )}
      {trip.notice && <p className="note">{trip.notice}</p>}
      <div className="routes" role="radiogroup" aria-labelledby="routes-heading">
        {trip.routes.map((route) => (
          <RouteSummary
            key={route.id}
            route={route}
            longest={longest}
            selected={route.id === selectedId}
            reason={route.id === trip.recommended_route_id ? trip.recommendation_reason : null}
            onSelect={() => onSelect(route.id)}
          />
        ))}
      </div>
      <p className="note">Times are driving time only and exclude required rest breaks.</p>
    </section>
  )
}

interface SummaryProps {
  route: Route
  longest: number
  selected: boolean
  reason: string | null
  onSelect: () => void
}

function RouteSummary({ route, longest, selected, reason, onSelect }: SummaryProps) {
  const timezone = route.checkpoints.at(-1)?.timezone ?? 'UTC'
  return (
    <label className="route">
      <input type="radio" name="route" checked={selected} onChange={onSelect} />
      <span className="route-title">
        <span className="route-letter" aria-hidden="true">
          {route.id}
        </span>
        <span>Route {route.id}</span>
        {reason && <span className="recommended">Recommended</span>}
      </span>
      <span className="route-time">{formatDuration(route.duration_minutes)}</span>
      <span className="route-meta">
        {formatMiles(route.distance_miles)}, arrives {formatTime(route.arrival_utc, timezone)}
      </span>
      {/* Every strip shares one mile scale, so a longer route draws a longer strip. */}
      <span className="strip" aria-hidden="true">
        {riskSegments(route).map(({ risk, start, end }) => (
          <span
            key={start}
            style={{
              width: `${((end - start) / longest) * 100}%`,
              background: riskColor[risk],
            }}
          />
        ))}
      </span>
      <span className="risk-miles">
        {RISKS.filter((risk) => route.miles_by_risk[risk] > 0).map((risk) => (
          <span key={risk}>
            <i style={{ background: riskColor[risk] }} />
            {riskLabel[risk]} {formatMiles(route.miles_by_risk[risk])}
          </span>
        ))}
        <span className="route-average">Avg. risk {route.average_risk.toFixed(2)} / 4</span>
      </span>
      {reason && <span className="reason">{reason}</span>}
    </label>
  )
}
