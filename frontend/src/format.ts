import type { Checkpoint, Place } from './api/types'

export const formatPlace = ({ name, region }: Place) => (region ? `${name}, ${region}` : name)

export const formatMiles = (miles: number) =>
  `${miles.toLocaleString('en-US', { maximumFractionDigits: miles < 10 ? 1 : 0 })} mi`

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`
}

// Creating a formatter is slow, and the slider needs one on every frame.
const timeFormats = new Map<string, Intl.DateTimeFormat>()

export function formatTime(time: string | number, timeZone: string) {
  let format = timeFormats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    })
    timeFormats.set(timeZone, format)
  }
  return format.format(new Date(time))
}

/** Show the precision the API classifies, so values near a threshold match their risk. */
export const formatWeather = (point: Checkpoint) => ({
  wind: `${point.wind_mph.toFixed(1)} mph, gusts ${point.gust_mph.toFixed(1)}`,
  rain: `${point.rain_in_hr.toFixed(3)} in/hr`,
  snow: `${point.snow_in_hr.toFixed(3)} in/hr`,
})
