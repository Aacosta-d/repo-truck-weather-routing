import { expect, test } from '@playwright/test'
import { chicago, denver, trip } from '../src/test/fixtures'

test('plan a trip, switch route, open a checkpoint and move the forecast', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  // A blank map style keeps the test off the network.
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  )
  await page.route('**/api/health', (route) => route.fulfill({ json: { status: 'ok' } }))
  await page.route('**/api/places*', (route) =>
    route.fulfill({ json: [route.request().url().includes('Chi') ? chicago : denver] }),
  )
  await page.route('**/api/trips', (route) => route.fulfill({ json: trip() }))
  await page.route('**/api/corridor', (route) =>
    route.fulfill({
      json: {
        hours: [],
        spacing: 1,
        cells: [40, 41, 42].flatMap((lat) =>
          [-91, -90, -89].map((lon) => ({ lat, lon, risk: Array(49).fill(2) })),
        ),
      },
    }),
  )

  await page.goto('/')
  const map = page.getByRole('region', { name: 'Route map' })
  const box = await map.boundingBox()
  if (!box) throw new Error('Map is not visible')
  await page.getByLabel('Origin', { exact: true }).fill('Chi')
  await page.getByRole('option', { name: /Chicago/ }).click()
  await page.getByLabel('Destination', { exact: true }).fill('Den')
  await page.getByRole('option', { name: /Denver/ }).click()
  await page.getByRole('button', { name: 'Compare routes' }).click()
  await expect(page.getByText('Recommended')).toBeVisible()

  await page.getByText('Route B', { exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Route B checkpoints' })).toBeVisible()

  const slider = page.getByRole('slider')
  await slider.focus()
  await slider.press('End')
  await expect(page.getByText('+48 h').last()).toBeVisible()

  // The map keeps its size, so the fitted route stays in view.
  expect(await map.boundingBox()).toEqual(box)
  // Once the map settles, the middle checkpoint is at its center. Every click opens it.
  await page.waitForTimeout(1000)
  for (let click = 0; click < 3; click++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByText('Route B, mile 50')).toBeVisible({ timeout: 1000 })
    await page.waitForTimeout(400)
  }
  await page.getByText('Route C', { exact: true }).click()
  await expect(page.getByText('Route B, mile 50')).toBeHidden()
  expect(errors).toEqual([])
})
