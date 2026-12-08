import type { Position, Risk, Route } from '../api/types'

export interface RiskSegment {
  risk: Risk
  /** Miles from the origin. */
  start: number
  end: number
}

/** Split a route where its risk changes: halfway between checkpoints, as the API counts miles. */
export function riskSegments(route: Route): RiskSegment[] {
  const { checkpoints, distance_miles } = route
  const segments: RiskSegment[] = []
  checkpoints.forEach(({ mile, risk }, i) => {
    const next = checkpoints[i + 1]
    const end = next ? (mile + next.mile) / 2 : distance_miles
    const previous = segments.at(-1)
    if (previous?.risk === risk) previous.end = end
    else segments.push({ risk, start: previous?.end ?? 0, end })
  })
  return segments
}

/** Cut the route's shape into one connected line per risk segment. */
export function segmentLines(route: Route): { risk: Risk; positions: Position[] }[] {
  const { geometry, distance_miles } = route
  const along = [0]
  for (let i = 1; i < geometry.length; i++) {
    along.push((along[i - 1] ?? 0) + distance(geometry[i - 1], geometry[i]))
  }
  const total = along.at(-1) || 1

  let next = 0
  let start = geometry[0]
  return riskSegments(route).map(({ risk, end }) => {
    const target = (end / distance_miles) * total
    const positions: Position[] = start ? [start] : []
    while (next < geometry.length && (along[next] ?? 0) < target) {
      const position = geometry[next++]
      if (position && position !== start) positions.push(position)
    }
    const [before, after] = [geometry[next - 1], geometry[next]]
    if (before && after) {
      const from = along[next - 1] ?? 0
      const share = (target - from) / ((along[next] ?? 0) - from || 1)
      start = [
        before[0] + share * (after[0] - before[0]),
        before[1] + share * (after[1] - before[1]),
      ]
      positions.push(start)
    }
    return { risk, positions }
  })
}

/** Relative ground distance. Accurate for the short steps of a road shape. */
function distance(a?: Position, b?: Position) {
  if (!a || !b) return 0
  const shrink = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180)
  return Math.hypot((b[0] - a[0]) * shrink, b[1] - a[1])
}
