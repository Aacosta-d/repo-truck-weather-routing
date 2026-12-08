import type { Checkpoint, Place } from './api/types'

export const formatPlace = ({ name, region }: Place) => (region ? `${name}, ${region}` : name)

export const formatMiles = (miles: number) =>
  `${miles.toLocaleString('en-US', { maximumFractionDigits: miles < 10 ? 1 : 0 })} mi`

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`
}

export const formatTime = (time: string | number, timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(new Date(time))

/** Show the precision the API classifies, so values near a threshold match their risk. */
export const formatWeather = (point: Checkpoint) => ({
  wind: `${point.wind_mph.toFixed(1)} mph, gusts ${point.gust_mph.toFixed(1)}`,
  rain: `${point.rain_in_hr.toFixed(3)} in/hr`,
  snow: `${point.snow_in_hr.toFixed(3)} in/hr`,
})
