import type { Route } from '../api/types'
import { formatTime, formatWeather } from '../format'
import { riskColor, riskLabel } from '../risk'

export function CheckpointTable({ route }: { route: Route }) {
  return (
    <section aria-labelledby="checkpoints-heading">
      <h2 id="checkpoints-heading">Route {route.id} checkpoints</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Mile</th>
            <th scope="col">ETA</th>
            <th scope="col">Risk</th>
            <th scope="col">Weather at ETA</th>
          </tr>
        </thead>
        <tbody>
          {route.checkpoints.map((point) => {
            const weather = formatWeather(point)
            return (
              <tr key={point.mile}>
                <td>{Math.round(point.mile)}</td>
                <td>{formatTime(point.eta_utc, point.timezone)}</td>
                <td>
                  <i style={{ background: riskColor[point.risk] }} />
                  {riskLabel[point.risk]}
                </td>
                <td>
                  Wind {weather.wind}
                  {point.rain_in_hr > 0 && <>, rain {weather.rain}</>}
                  {point.snow_in_hr > 0 && <>, snow {weather.snow}</>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}
