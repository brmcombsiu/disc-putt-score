import { expect, test, type Page } from '@playwright/test'
import { start, tap } from './util'

const useLocalRelay = async (page: Page) => {
  await page.goto('./#/settings')
  await page.getByText('Connection, advanced').click()
  await page.getByLabel('Introduction relays').fill(`ws://localhost:${process.env.PORT ?? '4179'}`)
  await page.getByLabel('TURN server').focus()
}

test('two phones score together over WebRTC', async ({ browser }) => {
  test.setTimeout(90_000)
  const host = await (await browser.newContext()).newPage()
  const guest = await (await browser.newContext()).newPage()
  await useLocalRelay(host)
  await useLocalRelay(guest)
  await start(host, 'ladder', ['Ana', 'Ben'], 'league')
  await tap(host, 'Make')
  const card = host.url()
  await host.getByRole('button', { name: /Open sharing/ }).click()

  // Join to watch first.
  const viewer = await host.locator('.code').innerText()
  await guest.goto(`./#/join?c=${viewer}`)
  await guest.getByText('I’m playing').click()
  await guest.getByRole('button', { name: 'Join to watch' }).click()
  await expect(guest.locator('.card-row')).toBeVisible({ timeout: 40_000 })
  await guest.locator('.card-row').click()
  await expect(guest.getByText('You’re watching.')).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Make', exact: true })).toHaveCount(0)
  await expect(host.getByText('Everything here is on another phone too.')).toBeVisible()

  // Then unlock scoring with the scorer code.
  await host.getByText('Score', { exact: true }).click()
  const scorer = await host.locator('.code').innerText()
  expect(scorer).toMatch(/^S-/)
  await guest.getByRole('button', { name: /Open sharing/ }).click()
  await guest.getByLabel('Scorer code').fill(scorer)
  await guest.getByRole('button', { name: 'Unlock' }).click()
  await guest.goto(card.replace(/^[^#]*/, './'))
  await tap(guest, 'Make')
  await host.goto(card)
  await expect(host.locator('.players')).toContainText('2')
  await expect(host.locator('.now-prompt')).toHaveText('Putt 3 of 5')
  await tap(host, 'Miss')
  await expect(guest.locator('.now-prompt')).toHaveText('Putt 4 of 5')
})

test('someone who joins over WebRTC can ask to play', async ({ browser }) => {
  test.setTimeout(90_000)
  const host = await (await browser.newContext()).newPage()
  const guest = await (await browser.newContext()).newPage()
  await useLocalRelay(host)
  await useLocalRelay(guest)
  await start(host, 'ladder', ['Ana', 'Ben'], 'league')
  await host.getByRole('button', { name: /Open sharing/ }).click()
  await guest.goto(`./#/join?c=${await host.locator('.code').innerText()}`)
  await guest.getByRole('textbox', { name: 'Your name' }).fill('Marcus')
  await guest.getByRole('button', { name: 'Join to watch' }).click()
  await host.getByRole('button', { name: /Marcus wants to play/ }).click({ timeout: 40_000 })
  await host.getByRole('button', { name: 'Check in 1' }).click()
  await guest.getByRole('button', { name: 'Board' }).click()
  await expect(guest.locator('.standings')).toContainText('Marcus')
})
