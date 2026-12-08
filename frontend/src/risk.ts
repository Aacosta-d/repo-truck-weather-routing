import type { Risk } from './api/types'

export const riskLabel: Record<Risk, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  severe: 'Severe',
  no_travel: 'No Travel',
}

/** Adjacent levels stay distinguishable with color vision deficiency. */
export const riskColor: Record<Risk, string> = {
  low: '#3a9a7b',
  moderate: '#e3b505',
  high: '#e0701a',
  severe: '#c4232c',
  no_travel: '#4a1248',
}
