import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { searchPlaces } from '../api/client'
import type { Place } from '../api/types'
import { formatPlace } from '../format'

interface Props {
  label: string
  place: Place | null
  error: string | undefined
  onChange: (place: Place | null) => void
}

const DEBOUNCE_MS = 250

export function PlaceField({ label, place, error, onChange }: Props) {
  const id = useId()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text])

  const search = useQuery({
    queryKey: ['places', query],
    queryFn: ({ signal }) => searchPlaces(query, signal),
    enabled: query.length >= 2,
    staleTime: Infinity,
    retry: false,
  })
  const upToDate = query.length >= 2 && query === text.trim()
  const options = upToDate ? (search.data ?? []) : []
  const status = search.isError
    ? 'Place search is unavailable. Try again.'
    : search.isSuccess && options.length === 0
      ? 'No US city or ZIP code matches.'
      : null

  function choose(option: Place) {
    onChange(option)
    setOpen(false)
  }

  function handleKey(event: KeyboardEvent) {
    const option = options[active]
    if (event.key === 'Escape') setOpen(false)
    if (!open && event.key === 'ArrowDown') setOpen(true)
    if (!open || !option) return
    if (event.key === 'Enter') {
      event.preventDefault()
      choose(option)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((active + step + options.length) % options.length)
    }
  }

  return (
    <div className="field place">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        role="combobox"
        autoComplete="off"
        placeholder="City or ZIP code"
        value={place ? formatPlace(place) : text}
        aria-expanded={open && options.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && options[active] ? `${id}-${active}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          setText(event.target.value)
          setActive(0)
          setOpen(true)
          onChange(null)
        }}
        onKeyDown={handleKey}
        onBlur={() => setOpen(false)}
      />
      {open && options.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="options">
          {options.map((option, i) => (
            <li
              key={`${option.lat},${option.lon}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keep focus in the input so blur does not close the list first.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              {option.name}
              <span>{option.region}</span>
            </li>
          ))}
        </ul>
      )}
      {open && upToDate && status && (
        <p className="options empty" role="status">
          {status}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
