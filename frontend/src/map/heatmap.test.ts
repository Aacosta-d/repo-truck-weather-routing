import { expect, test } from 'vitest'
import { RISKS, type Position } from '../api/types'
import { riskColor } from '../risk'
import { buildGrid, corridorBounds, renderHour } from './heatmap'

// One storm cell at 40, -90 in a calm grid, then calm, then no travel everywhere.
const cells = [38, 39, 40, 41, 42].flatMap((lat) =>
  [-92, -91, -90, -89, -88].map((lon) => ({
    lat,
    lon,
    risk: [lat === 40 && lon === -90 ? 4 : 0, 0, 4],
  })),
)
const corridor = { hours: [], spacing: 1, cells }
const paths: Position[][] = [
  [
    [-92, 40],
    [-88, 40],
  ],
]
const bounds = { west: -92.5, east: -85.5, south: 36, north: 44 }
const [width, height] = [351, 401]

function pixel(hour: number, lon: number, lat = 40) {
  const grid = buildGrid(corridor, paths, width, height, bounds)
  const out = new Uint8ClampedArray(width * height * 4)
  renderHour(grid, cells, hour, out)
  const mercator = (value: number) =>
    Math.log(Math.tan(Math.PI / 4 + (value * Math.PI) / 360))
  const x = Math.floor(((lon - bounds.west) / (bounds.east - bounds.west)) * width)
  const y = Math.floor(
    ((mercator(bounds.north) - mercator(lat)) /
      (mercator(bounds.north) - mercator(bounds.south))) *
      height,
  )
  const at = (y * width + x) * 4
  return Array.from(out.slice(at, at + 4))
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const distance = (a: number[], b: number[]) =>
  Math.max(...a.slice(0, 3).map((value, i) => Math.abs(value - (b[i] ?? 0))))

test.each([
  [0, 4],
  [1, 0],
])('a pixel on a cell shows that cell at hour %i', (hour, level) => {
  const expected = rgb(riskColor[RISKS[level] ?? 'low'])
  expect(distance(pixel(hour, -90), expected)).toBeLessThan(12)
})

test('a fractional hour blends the hours around it', () => {
  // Halfway between low and no travel is high.
  expect(distance(pixel(1.5, -90), rgb(riskColor.high))).toBeLessThan(12)
})

test('land beyond the corridor is transparent', () => {
  expect(pixel(0, -90, 43.5)[3]).toBe(0)
  expect(pixel(0, -90)[3]).toBeGreaterThan(0)
})

test('the corridor is continuous between widely spaced path points', () => {
  expect(pixel(1, -90.6)[3]).toBe(pixel(1, -91.9)[3])
})

test('bounds contain the whole corridor', () => {
  const result = corridorBounds(paths)
  expect(result.west).toBeLessThan(-92.5)
  expect(result.north).toBeGreaterThan(40.4)
})
