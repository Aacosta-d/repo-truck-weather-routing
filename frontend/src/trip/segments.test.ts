import { expect, test } from 'vitest'
import { route } from '../test/fixtures'
import { riskSegments, segmentLines } from './segments'

test('segments change halfway between checkpoints', () => {
  expect(riskSegments(route('A', 1, ['low', 'high', 'severe']))).toEqual([
    { risk: 'low', start: 0, end: 25 },
    { risk: 'high', start: 25, end: 75 },
    { risk: 'severe', start: 75, end: 100 },
  ])
})

test('neighbouring stretches with equal risk are merged', () => {
  expect(riskSegments(route('A', 1, ['low', 'low', 'high']))).toEqual([
    { risk: 'low', start: 0, end: 75 },
    { risk: 'high', start: 75, end: 100 },
  ])
})

test('map lines split at the segment boundary and stay connected', () => {
  const [first, second] = segmentLines(route('A', 1, ['low', 'low', 'high']))
  expect(first?.positions.at(-1)?.[1]).toBeCloseTo(40 + 75 / 69.1, 3)
  expect(second?.positions[0]).toEqual(first?.positions.at(-1))
  expect(second?.positions.at(-1)?.[1]).toBeCloseTo(40 + 100 / 69.1, 3)
})
