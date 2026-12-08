import { useEffect, useState } from 'react'
import { formatTime } from '../format'

interface Props {
  departureUtc: string
  timezone: string
  onHour: (hour: number) => void
}

const LAST_HOUR = 48
const HOURS_PER_SECOND = 4
const HOUR_MS = 3_600_000

export function ForecastSlider({ departureUtc, timezone, onHour }: Props) {
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => onHour(hour), [hour, onHour])

  const atEnd = hour >= LAST_HOUR
  const isPlaying = playing && !atEnd

  useEffect(() => {
    if (!isPlaying) return
    let last = performance.now()
    let frame = requestAnimationFrame(function advance(now) {
      const elapsed = (Math.max(0, now - last) / 1000) * HOURS_PER_SECOND
      last = now
      setHour((current) => Math.min(LAST_HOUR, current + elapsed))
      frame = requestAnimationFrame(advance)
    })
    return () => cancelAnimationFrame(frame)
  }, [isPlaying])

  const shownHour = Math.floor(hour)
  const time = formatTime(Date.parse(departureUtc) + shownHour * HOUR_MS, timezone)

  function togglePlay() {
    if (atEnd) setHour(0)
    else if (isPlaying) setHour(Math.round(hour))
    setPlaying(!isPlaying)
  }

  return (
    <div className="slider">
      <button type="button" onClick={togglePlay}>
        {isPlaying ? 'Pause' : 'Play'}
      </button>
      <div className="slider-track">
        <input
          type="range"
          min={0}
          max={LAST_HOUR}
          step={isPlaying ? 'any' : 1}
          value={hour}
          aria-label="Forecast hour after departure"
          aria-valuetext={`${shownHour} hours after departure, ${time}`}
          onChange={(event) => {
            setPlaying(false)
            setHour(Math.round(Number(event.target.value)))
          }}
        />
        <div className="ticks" aria-hidden="true">
          {[0, 12, 24, 36, 48].map((tick) => (
            <span key={tick}>{tick ? `+${tick} h` : 'Departure'}</span>
          ))}
        </div>
      </div>
      <output>
        <strong>+{shownHour} h</strong>
        {time}
      </output>
    </div>
  )
}
