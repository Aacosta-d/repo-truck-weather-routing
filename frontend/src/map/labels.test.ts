import { expect, test } from 'vitest'
import type { Position } from '../api/types'
import { route } from '../test/fixtures'
import { labelPositions } from './labels'

function through(id: string, positions: Position[]) {
  const base = route(id, 1)
  const [point] = base.checkpoints
  if (!point) throw new Error('Fixture has no checkpoints')
  return { ...base, checkpoints: positions.map(([lon, lat]) => ({ ...point, lon, lat })) }
}

test('each label sits where its route is farthest from the others', () => {
  const start: Position = [-90, 40]
  const end: Position = [-80, 40]
  const north = through('A', [start, [-88, 40.5], [-85, 43], end])
  const south = through('B', [start, [-88, 39.5], [-85, 37], end])
  expect(labelPositions([north, south])).toEqual([
    { id: 'A', position: [-85, 43] },
    { id: 'B', position: [-85, 37] },
  ])
})

test('a single route is labelled at its middle checkpoint', () => {
  const only = through('A', [
    [-90, 40],
    [-85, 41],
    [-80, 40],
  ])
  expect(labelPositions([only])).toEqual([{ id: 'A', position: [-85, 41] }])
})
