import type { Position, Route } from '../api/types'

/** Place each route's label at the checkpoint farthest from every other route. */
export function labelPositions(routes: Route[]): { id: string; position: Position }[] {
  return routes.flatMap((route) => {
    const others = routes.filter((other) => other !== route).flatMap((other) => other.checkpoints)
    const middle = route.checkpoints[Math.floor(route.checkpoints.length / 2)]
    if (!middle) return []

    let best = middle
    let farthest = 0
    for (const point of others.length ? route.checkpoints : []) {
      const shrink = Math.cos((point.lat * Math.PI) / 180)
      const gap = Math.min(
        ...others.map(({ lon, lat }) => Math.hypot((lon - point.lon) * shrink, lat - point.lat)),
      )
      if (gap > farthest) {
        farthest = gap
        best = point
      }
    }
    return [{ id: route.id, position: [best.lon, best.lat] as Position }]
  })
}
