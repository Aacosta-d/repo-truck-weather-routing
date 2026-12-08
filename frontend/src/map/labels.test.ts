import { expect, test } from 'vitest'
import type { Position } from '../api/types'
import { route } from '../test/fixtures'
import { labelPositions } from './labels'

function through(id: string, positions: Position[]) {
  return { ...route(id, 1), geometry: positions }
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

test('a single route is labelled in the middle', () => {
  const only = through('A', [
    [-90, 40],
    [-85, 41],
    [-80, 40],
  ])
  expect(labelPositions([only])).toEqual([{ id: 'A', position: [-85, 41] }])
})

test('labels stay off the origin and destination', () => {
  const long = through('A', [
    [-90, 40],
    [-85, 40],
    [-80, 45],
  ])
  const short = through('B', [
    [-90, 40],
    [-87, 39],
    [-84, 40],
  ])
  expect(labelPositions([long, short])[0]?.position).toEqual([-85, 40])
})
