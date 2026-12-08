/**
 * Turns a coarse grid of corridor forecasts into a smooth image.
 *
 * Locating each pixel in the grid is independent of time, so it happens once
 * per trip. Drawing an hour is then a few multiplications per pixel.
 */
import { RISKS, type Corridor, type CorridorCell, type Position } from '../api/types'
import { riskColor } from '../risk'

export interface Bounds {
  west: number
  east: number
  south: number
  north: number
}

export interface Grid {
  /** For each pixel, the indexes of the four cells around it. */
  cells: Uint16Array
  /** For each pixel, how much each of those cells counts. Sums to 1. */
  weights: Float32Array
  /** For each pixel, 0 outside the corridor to 1 near a route. */
  coverage: Float32Array
}

const CORNERS = 4
const MILES_PER_DEGREE = 69.1
const CORRIDOR_MILES = 35
const FADE_MILES = 12
const COLOR_STEPS = 64
const MAX_LEVEL = RISKS.length - 1
const LOW_OPACITY = 70
const RISK_OPACITY = 175

const radians = (degrees: number) => (degrees * Math.PI) / 180

export const mercatorY = (lat: number) =>
  (Math.log(Math.tan(Math.PI / 4 + radians(lat) / 2)) * 180) / Math.PI

const latitude = (y: number) => (Math.atan(Math.exp(radians(y))) * 360) / Math.PI - 90

export function corridorBounds(paths: Position[][]): Bounds {
  const lons = paths.flat().map(([lon]) => lon)
  const lats = paths.flat().map(([, lat]) => lat)
  const [south, north] = [Math.min(...lats), Math.max(...lats)]
  const margin = CORRIDOR_MILES / MILES_PER_DEGREE
  const lonMargin = margin / Math.cos(radians(Math.max(Math.abs(south), Math.abs(north))))
  return {
    west: Math.min(...lons) - lonMargin,
    east: Math.max(...lons) + lonMargin,
    south: south - margin,
    north: north + margin,
  }
}

export function buildGrid(
  { cells, spacing }: Corridor,
  paths: Position[][],
  width: number,
  height: number,
  bounds: Bounds,
): Grid {
  const grid: Grid = {
    cells: new Uint16Array(width * height * CORNERS),
    weights: new Float32Array(width * height * CORNERS),
    coverage: new Float32Array(width * height),
  }
  const key = (row: number, column: number) => row * 10_000 + column
  const indexes = new Map(
    cells.map(({ lat, lon }, i) => [
      key(Math.round(lat / spacing), Math.round(lon / spacing)),
      i,
    ]),
  )
  const segments = paths.flatMap((path) =>
    path.slice(1).map((end, i): Segment => {
      const [lon, lat] = path[i] ?? end
      return { lon, lat, dLon: end[0] - lon, dLat: end[1] - lat }
    }),
  )
  const top = mercatorY(bounds.north)
  const tall = top - mercatorY(bounds.south)

  for (let y = 0; y < height; y++) {
    const lat = latitude(top - ((y + 0.5) / height) * tall)
    const shrink = Math.cos(radians(lat))
    const row = Math.floor(lat / spacing)
    const up = lat / spacing - row

    for (let x = 0; x < width; x++) {
      const lon = bounds.west + ((x + 0.5) / width) * (bounds.east - bounds.west)
      const miles = distanceToPaths(lon, lat, shrink, segments) * MILES_PER_DEGREE
      if (miles >= CORRIDOR_MILES) continue

      const column = Math.floor(lon / spacing)
      const right = lon / spacing - column
      const corners = [
        [indexes.get(key(row, column)), (1 - up) * (1 - right)],
        [indexes.get(key(row, column + 1)), (1 - up) * right],
        [indexes.get(key(row + 1, column)), up * (1 - right)],
        [indexes.get(key(row + 1, column + 1)), up * right],
      ] as const
      // At the corridor's edge some corners have no forecast; the others fill in.
      const total = corners.reduce((sum, [i, weight]) => (i === undefined ? sum : sum + weight), 0)
      if (total === 0) continue

      const pixel = y * width + x
      corners.forEach(([i, weight], corner) => {
        if (i === undefined) return
        grid.cells[pixel * CORNERS + corner] = i
        grid.weights[pixel * CORNERS + corner] = weight / total
      })
      grid.coverage[pixel] = Math.min(1, (CORRIDOR_MILES - miles) / FADE_MILES)
    }
  }
  return grid
}

/** Draw the risk at `hour`, blending between whole hours, as RGBA pixels. */
export function renderHour(
  grid: Grid,
  cells: CorridorCell[],
  hour: number,
  out: Uint8ClampedArray,
): void {
  const before = Math.floor(hour)
  const share = hour - before
  const levels = Float32Array.from(cells, ({ risk }) => {
    const start = risk[before] ?? 0
    return start + share * ((risk[before + 1] ?? start) - start)
  })

  for (let pixel = 0; pixel < grid.coverage.length; pixel++) {
    const coverage = grid.coverage[pixel] ?? 0
    if (coverage === 0) continue
    let level = 0
    for (let i = pixel * CORNERS; i < (pixel + 1) * CORNERS; i++) {
      level += (grid.weights[i] ?? 0) * (levels[grid.cells[i] ?? 0] ?? 0)
    }
    const color = Math.round(level * COLOR_STEPS) * 4
    const target = pixel * 4
    out[target] = palette[color] ?? 0
    out[target + 1] = palette[color + 1] ?? 0
    out[target + 2] = palette[color + 2] ?? 0
    out[target + 3] = (palette[color + 3] ?? 0) * coverage
  }
}

interface Segment {
  lon: number
  lat: number
  dLon: number
  dLat: number
}

/** Distance to the nearest path, in degrees of latitude. */
function distanceToPaths(lon: number, lat: number, shrink: number, segments: Segment[]) {
  // Runs millions of times, so it avoids allocating.
  let nearest = Infinity
  for (const segment of segments) {
    const x = (lon - segment.lon) * shrink
    const y = lat - segment.lat
    const dx = segment.dLon * shrink
    const dy = segment.dLat
    const along = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy || 1)))
    const offX = x - along * dx
    const offY = y - along * dy
    nearest = Math.min(nearest, offX * offX + offY * offY)
  }
  return Math.sqrt(nearest)
}

const palette = buildPalette()

function buildPalette() {
  const stops = RISKS.map((risk) =>
    [1, 3, 5].map((i) => parseInt(riskColor[risk].slice(i, i + 2), 16)),
  )
  const colors = new Uint8ClampedArray((MAX_LEVEL * COLOR_STEPS + 1) * 4)
  for (let step = 0; step <= MAX_LEVEL * COLOR_STEPS; step++) {
    const level = step / COLOR_STEPS
    const from = Math.min(Math.floor(level), MAX_LEVEL - 1)
    for (let channel = 0; channel < 3; channel++) {
      const start = stops[from]?.[channel] ?? 0
      const end = stops[from + 1]?.[channel] ?? 0
      colors[step * 4 + channel] = start + (level - from) * (end - start)
    }
    colors[step * 4 + 3] = LOW_OPACITY + Math.min(1, level) * (RISK_OPACITY - LOW_OPACITY)
  }
  return colors
}
