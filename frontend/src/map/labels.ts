import type { Position, Route } from '../api/types'

const CANDIDATES = 60

/** Place each route's label where it is farthest from the others, away from both ends. */
export function labelPositions(routes: Route[]): { id: string; position: Position }[] {
  const lines = routes.map((route) => thin(route.geometry))
  return routes.flatMap(({ id }, i) => {
    const line = lines[i] ?? []
    const others = lines.filter((_, other) => other !== i).flat()
    let position = line[Math.floor(line.length / 2)]
    if (!position) return []

    let farthest = 0
    for (const candidate of others.length ? line.slice(1, -1) : []) {
      const gap = Math.min(...others.map((other) => distance(candidate, other)))
      if (gap > farthest) {
        farthest = gap
        position = candidate
      }
    }
    return [{ id, position }]
  })
}

function thin(positions: Position[]) {
  const step = Math.max(1, Math.floor(positions.length / CANDIDATES))
  return positions.filter((_, i) => i % step === 0 || i === positions.length - 1)
}

function distance([lonA, latA]: Position, [lonB, latB]: Position) {
  return Math.hypot((lonB - lonA) * Math.cos((latA * Math.PI) / 180), latB - latA)
}
