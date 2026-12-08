import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import App from './App'
import type { Trip } from './api/types'
import { chicago, denver, route, trip } from './test/fixtures'

let mapFails = false
vi.mock('./map/RouteMap', () => ({
  default: () => {
    if (mapFails) throw new Error('WebGL is unavailable')
    return <div>Map</div>
  },
}))

type Reply = { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>

let trips: Reply[]
let corridor: Reply
let calls: { path: string; body?: unknown }[]

beforeEach(() => {
  trips = [{ body: trip() }]
  corridor = { body: { hours: Array(49).fill('2026-12-10T13:00:00Z'), spacing: 0.25, cells: [] } }
  calls = []
  mapFails = false
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace(/^.*\/api/, '')
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    let reply: Reply = { body: { status: 'ok' } }
    if (path.startsWith('/places')) {
      reply = { body: path.includes('Chi') ? [chicago] : [denver] }
    } else if (path === '/trips') {
      reply = trips.shift() ?? { status: 500, body: {} }
    } else if (path === '/corridor') {
      reply = corridor
    }
    const { status = 200, body } = await reply
    return new Response(JSON.stringify(body), { status })
  })
})

function start() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function fillTrip(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Origin'), 'Chi')
  await user.click(await screen.findByRole('option', { name: /Chicago/ }))
  await user.type(screen.getByLabelText('Destination'), 'Den')
  await user.click(await screen.findByRole('option', { name: /Denver/ }))
  const departure = screen.getByLabelText(/^Departure/)
  await user.clear(departure)
  await user.type(departure, '2026-12-10T07:00')
  await user.clear(screen.getByLabelText(/^Load weight/))
  await user.type(screen.getByLabelText(/^Load weight/), '42000')
  await user.click(screen.getByLabelText('10 mi'))
}

const submit = () => screen.getByRole('button', { name: /Compar/ })

test('sends the trip exactly as entered', async () => {
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  await screen.findByText('Recommended')
  expect(calls.find((call) => call.path === '/trips')?.body).toEqual({
    origin: chicago,
    destination: denver,
    departure_local: '2026-12-10T07:00',
    load_lb: 42000,
    interval_miles: 10,
  })
})

test('asks for a place from the list when text was only typed', async () => {
  const user = start()
  await user.type(screen.getByLabelText('Origin'), 'Chi')
  await user.click(submit())
  expect(screen.getAllByText('Choose a city from the list.').length).toBeGreaterThan(0)
  expect(calls.some((call) => call.path === '/trips')).toBe(false)
})

test('explains the recommendation and shows ETAs with their time zone', async () => {
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  const recommended = await screen.findByRole('radio', { name: /Route A/ })
  expect(recommended).toBeChecked()
  expect(screen.getByText('It has the fewest Severe miles.')).toBeVisible()
  const table = screen.getByRole('table')
  expect(within(table).getAllByText(/Dec 10, 8:00 AM MST/).length).toBe(3)
})

test('says do not depart when no route is recommended', async () => {
  const impassable = route('A', 1, ['no_travel'])
  impassable.miles_by_risk = { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 100 }
  trips = [{ body: trip({ recommended_route_id: null, routes: [impassable] }) }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  expect(await screen.findByText('Do not depart')).toBeVisible()
  expect(screen.queryByText('Recommended')).not.toBeInTheDocument()
})

test('keeps the form and offers a retry when a provider fails', async () => {
  const message = 'Route or weather data is unavailable right now.'
  trips = [
    { status: 503, body: { code: 'provider_unavailable', message, field: null } },
    { body: trip() },
  ]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.getByLabelText('Origin')).toHaveValue('Chicago, Illinois')
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Recommended')).toBeVisible()
})

test('shows a field error from the server on that field', async () => {
  const message = 'Choose a departure time in the future.'
  trips = [{ status: 400, body: { code: 'invalid_input', message, field: 'departure_local' } }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  await screen.findByText(message)
  expect(screen.getByLabelText(/^Departure/)).toHaveAccessibleDescription(message)
})

test('a failed trip is not sent again when the window regains focus', async () => {
  trips = [{ status: 503, body: { message: 'Unavailable', field: null } }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  await screen.findByText('Unavailable')
  window.dispatchEvent(new Event('visibilitychange'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(calls.filter((call) => call.path === '/trips')).toHaveLength(1)
})

test('the form survives a map that cannot start', async () => {
  mapFails = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  start()
  expect(await screen.findByText(/map could not load/)).toBeVisible()
  expect(submit()).toBeVisible()
  vi.restoreAllMocks()
})

test('the default departure follows the origin time zone until it is edited', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T20:33:00Z'))
  const user = start()
  const departure = screen.getByLabelText(/^Departure/)
  await user.type(screen.getByLabelText('Origin'), 'Den')
  await user.click(await screen.findByRole('option', { name: /Denver/ }))
  expect(departure).toHaveValue('2026-12-10T14:00')
  await user.clear(departure)
  await user.type(departure, '2026-12-11T06:00')
  await user.clear(screen.getByLabelText('Origin'))
  await user.type(screen.getByLabelText('Origin'), 'Chi')
  await user.click(await screen.findByRole('option', { name: /Chicago/ }))
  expect(departure).toHaveValue('2026-12-11T06:00')
  vi.restoreAllMocks()
})

test('submitting an incomplete form moves focus to the first error', async () => {
  const user = start()
  await user.click(submit())
  expect(screen.getByLabelText('Origin')).toHaveFocus()
})

test('correcting a field clears its error, from the form or the server', async () => {
  const message = 'Choose a departure time in the future.'
  trips = [{ status: 400, body: { code: 'invalid_input', message, field: 'departure_local' } }]
  const user = start()
  await user.click(submit())
  expect(screen.getAllByText('Choose a city from the list.')).toHaveLength(2)
  await fillTrip(user)
  expect(screen.queryByText('Choose a city from the list.')).not.toBeInTheDocument()
  await user.click(submit())
  await screen.findByText(message)
  await user.type(screen.getByLabelText(/^Departure/), '2026-12-11T07:00')
  expect(screen.queryByText(message)).not.toBeInTheDocument()
})

test('does not offer a retry when no route exists', async () => {
  const message = 'No truck route connects these places.'
  trips = [{ status: 422, body: { code: 'no_route', message, field: null } }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  expect(await screen.findByText(message)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
})

test('results name the trip they belong to after the form changes', async () => {
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  await screen.findByText('Recommended')
  await user.clear(screen.getByLabelText('Destination'))
  expect(screen.getByText('Chicago to Denver with 42,000 lb')).toBeVisible()
})

test('a route card names its highest risk', async () => {
  trips = [{ body: trip({ routes: [route('A', 1, ['low', 'severe', 'high'])] }) }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  expect(
    await screen.findByText('Highest: Severe wind at mile 50, Dec 10, 8:00 AM MST'),
  ).toBeVisible()
})

test('a late first response does not replace the second trip', async () => {
  let finishFirst: (reply: { body: Trip }) => void = () => undefined
  const first = new Promise<{ body: Trip }>((resolve) => (finishFirst = resolve))
  trips = [first, { body: trip({ recommendation_reason: 'Second trip.' }) }]
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  await user.click(screen.getByLabelText('50 mi'))
  await user.click(submit())
  await screen.findByText('Second trip.')
  finishFirst({ body: trip({ recommendation_reason: 'First trip.' }) })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(screen.getByText('Second trip.')).toBeVisible()
  expect(screen.queryByText('First trip.')).not.toBeInTheDocument()
})

test('routes stay usable when the heatmap fails', async () => {
  corridor = { status: 503, body: { code: 'provider_unavailable', message: 'x', field: null } }
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  expect(await screen.findByRole('button', { name: 'Retry forecast' })).toBeVisible()
  expect(screen.getByText('Recommended')).toBeVisible()
})

test('moving the slider does not use the network', async () => {
  const user = start()
  await fillTrip(user)
  await user.click(submit())
  const slider = await screen.findByRole('slider', { name: /Forecast hour/ })
  const before = calls.length
  slider.focus()
  const { fireEvent } = await import('@testing-library/react')
  fireEvent.change(slider, { target: { value: '12' } })
  expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('12 hours'))
  expect(calls.length).toBe(before)
})
