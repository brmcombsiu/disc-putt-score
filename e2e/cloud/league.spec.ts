import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { checkLayout, tap } from '../util'

const eventId = (page: Page) => /#\/e\/([^/]+)/.exec(page.url())?.[1] ?? ''
const SHOTS = process.env.SHOTS
async function looksRight(page: Page, where: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${where}.png`, fullPage: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await checkLayout(page, where)
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`), where).toEqual([])
}

test('players check in by phone, score only their own card, and the season is public', async ({ page, browser }) => {
  test.setTimeout(45_000)
  page.on('pageerror', (e) => { throw e })
  await page.goto('./#/season')
  await page.getByRole('button', { name: 'New season' }).click()
  await page.getByLabel('Name').fill('Winter league')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Winter league' })).toBeVisible()

  await page.goto('./#/new/tworounds?as=league')
  await page.getByLabel('Add a player by name').fill('Ana')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Open check-in, deal cards later' }).click()
  await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible()
  const id = eventId(page)

  const ben = await (await browser.newContext()).newPage()
  await ben.goto(`./l/${id}`)
  await ben.getByRole('button', { name: 'Ask to play' }).click()
  await ben.getByLabel('Your name').fill('Ben')
  await ben.getByRole('dialog').getByRole('button', { name: 'Ask to play' }).click()
  await expect(page.getByRole('button', { name: 'Check in Ben', exact: true })).toBeVisible()
  await looksRight(page, 'check-in')
  await page.getByRole('button', { name: 'Check in Ben', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Checked in' })).toContainText('Ben')
  await ben.goto(`./#/e/${id}`)
  await expect(ben.getByText('Cards haven’t been set up yet.')).toBeVisible()
  await looksRight(ben, 'waiting-for-cards')

  await page.getByRole('button', { name: 'Deal cards' }).click()
  await page.getByText('In order picked').click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Fewer: Most players on a card' }).click()
  await page.getByRole('button', { name: 'Deal 2 players' }).click()
  await expect(page.locator('.card-row')).toHaveCount(2)

  // Ben's own card is marked and comes first; the other one only shows scores.
  await expect(ben.locator('.card-row').first()).toContainText('Yours to score')
  await looksRight(ben, 'own-card')
  await ben.locator('.card-row').last().click()
  await expect(ben.getByText('You can score your own card. This one belongs to someone else.')).toBeVisible()
  await expect(ben.getByRole('button', { name: 'Make', exact: true })).toHaveCount(0)
  await ben.goto(`./#/e/${id}`)
  await ben.locator('.card-row').first().click()
  await tap(ben, 'Make', 2)
  await page.getByRole('button', { name: 'Board' }).click()
  await expect(page.locator('.standings li').first()).toContainText('Ben')
  await expect(page.locator('.standings li').first()).toContainText('2')
  await expect(ben.getByRole('button', { name: 'Manage' })).toHaveCount(0)

  // Turned off, the phone can only watch, and what it entered stays.
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'Ben', exact: true }).click()
  await looksRight(page, 'player')
  await page.getByRole('button', { name: 'Stop their phone scoring' }).click()
  await expect(ben.getByText('You’re watching.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Asking to score their own card' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ben', exact: true }).click()
  await page.getByRole('button', { name: 'Let their phone score their card' }).click()
  await expect(ben.getByRole('button', { name: 'Make', exact: true })).toBeVisible()

  await page.goto(`./#/e/${id}/finish`)
  await page.getByRole('button', { name: 'Make results final' }).click()
  await looksRight(page, 'check-before-final')
  await page.getByRole('button', { name: 'Make final anyway' }).click()
  await page.getByRole('button', { name: 'Season standings' }).click()
  await looksRight(page, 'season')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined }) })
  await page.getByRole('button', { name: 'Send season link' }).click()
  await expect(page.getByText('Link copied')).toBeVisible()
  const link = (await page.evaluate(() => navigator.clipboard.readText())).split('\n').pop() ?? ''
  expect(link).toMatch(/\/s\/[0-9A-Z]{12}$/)

  const fan = await (await browser.newContext()).newPage()
  await fan.goto(link)
  await expect(fan.getByRole('heading', { name: 'Winter league' })).toBeVisible()
  await expect(fan.locator('.standings li')).toHaveCount(1)
  await expect(fan.locator('.standings li').first()).toContainText('Ben')
  await looksRight(fan, 'public-season')
  // A player who was there sees the same page from inside the app.
  await ben.goto('./#/season')
  await ben.goto('./#/')
  await ben.getByRole('button', { name: /^Season standings/ }).click()
  await expect(ben.locator('.standings li')).toHaveCount(1)
  await expect(ben.getByRole('button', { name: 'Season settings' })).toHaveCount(0)
})
