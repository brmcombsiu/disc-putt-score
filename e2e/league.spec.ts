import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { checkLayout, tap } from './util'

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e })
  // Contrast is checked on what's shown, not halfway through a fade.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.routeWebSocket((u) => u.hostname !== 'localhost', (ws) => ws.close())
})
/** Every size and colour scheme we promise to work in. */
async function looksRight(page: Page, where: string) {
  for (const [width, height] of [[320, 568], [430, 932], [375, 667]] as const) {
    await page.setViewportSize({ width, height })
    await checkLayout(page, `${where} at ${width}`)
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`), where).toEqual([])
  }
}
const addNames = async (page: Page, names: string) => {
  await page.getByLabel('Add a player by name').fill(names)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
}

test('a league night the director’s way, then the same again next week', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('./')
  await page.getByRole('button', { name: /12-Station Short and Long/ }).click()
  await looksRight(page, 'new event')
  await page.getByRole('button', { name: 'Open check-in, deal cards later' }).click()
  await expect(page.getByText('Nobody yet.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deal cards' })).toBeDisabled()
  await page.getByRole('button', { name: 'Add players' }).click()
  await addNames(page, 'Ana, Ben, Cal')
  await page.getByRole('button', { name: 'Check in 3' }).click()
  await page.getByRole('button', { name: 'Cards', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Checked in' }).getByRole('listitem')).toHaveCount(3)
  await looksRight(page, 'check-in')
  await page.getByRole('button', { name: 'Deal cards' }).click()
  await page.getByText('In order picked').click()
  await looksRight(page, 'deal cards')
  await page.getByRole('button', { name: 'Fewer: Most players on a card' }).click()
  await page.getByRole('button', { name: 'Fewer: Most players on a card' }).click()
  await page.getByRole('button', { name: 'Deal 3 players' }).click()
  await expect(page.locator('.card-row')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Deal again' })).toBeVisible()

  await page.locator('.card-row').first().click()
  await expect(page.locator('.now-where')).toContainText('Round 1: Short putts')
  await tap(page, 'Sweep')
  // What they just threw stays next to their name.
  await expect(page.locator('.players li').first().locator('.player-putts .make')).toHaveCount(2)
  await page.getByRole('button', { name: 'Scorecard' }).click()
  await expect(page.locator('.subtotal')).toHaveText('Round total2·')
  await page.getByRole('button', { name: 'Extra points or penalty' }).click()
  await looksRight(page, 'penalty')
  await page.getByLabel('Reason (optional)').fill('Step past the line')
  await page.getByRole('button', { name: '−1 point for Ana' }).click()
  await expect(page.locator('.players li').first()).toContainText('1')
  await page.getByRole('button', { name: 'Back to the event' }).click()
  await expect(page.getByRole('button', { name: 'Deal again' })).toHaveCount(0)

  // Dee is late and picks the card that hasn't started.
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'Add players' }).click()
  await addNames(page, 'Dea')
  // Fixing the name here opens on top and comes back to the same sheet, with Dee still picked.
  await page.getByRole('button', { name: 'Edit or remove players' }).click()
  await page.getByRole('button', { name: 'Dea', exact: true }).click()
  await page.getByLabel('Name', { exact: true }).fill('Dee')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Done editing' }).click()
  await expect(page.getByLabel('Card', { exact: false }).last()).toContainText('Choose for me (Card 2)')
  await looksRight(page, 'late arrival')
  await page.getByLabel('Card', { exact: false }).last().selectOption('new')
  await page.getByRole('button', { name: 'Check in 1' }).click()
  await expect(page.getByRole('button', { name: /^Card 3/ })).toContainText('Dee')

  await page.getByRole('button', { name: /^Finish/ }).click()
  await page.getByRole('button', { name: 'Make results final' }).click()
  await expect(page.getByRole('heading', { name: '3 cards aren’t finished' })).toBeVisible()
  await expect(page.locator('dialog')).toContainText('No putts entered')
  await looksRight(page, 'check before final')
  await page.getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByRole('heading', { name: 'Finish up' })).toBeVisible()
  await page.getByRole('button', { name: 'Make results final' }).click()
  await page.getByRole('button', { name: 'Make final anyway' }).click()
  await expect(page.getByRole('heading', { name: 'Final results' })).toBeVisible()

  await page.goto('./#/')
  await page.getByRole('button', { name: /^Repeat / }).click()
  // Only Ana putted, so only Ana is picked.
  await expect(page.getByRole('button', { name: 'Start with 1' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Who’s here' }).getByRole('button', { name: 'Ana' })).toHaveAttribute('aria-pressed', 'true')
  await looksRight(page, 'repeat')
  await page.getByRole('button', { name: 'Ben' }).click()
  await page.getByRole('button', { name: 'Start with 2' }).click()
  // One card, so it opens straight away with the same rules.
  await expect(page.locator('.now-where')).toContainText('Round 1: Short putts')
})

test('divisions have their own purses and season tables', async ({ page }) => {
  await page.goto('./#/season')
  await page.getByRole('button', { name: 'New season' }).click()
  await page.getByText('Separate standings for each division').click()
  await looksRight(page, 'new season')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Season settings' })).toBeVisible()
  await page.goto('./#/players')
  await page.getByLabel('Add players').fill('Ana, Ben, Cal')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  for (const [name, division] of [['Ana', 'Pro'], ['Ben', 'Am'], ['Cal', 'Am']] as const) {
    const row = page.getByRole('button', { name: new RegExp(`^${name}`) })
    await row.click()
    await page.getByLabel('Division').fill(division)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(row).toContainText(division)
  }
  await page.goto('./#/new/ladder?as=league')
  for (const name of ['Ana', 'Ben', 'Cal']) await page.getByRole('button', { name, exact: true }).click()
  await page.getByText('In order picked').click()
  await page.getByRole('button', { name: 'Start with 3' }).click()
  await tap(page, 'Sweep', 15)
  await expect(page.locator('.finished')).toBeVisible()
  await page.goto(page.url().replace(/\/score.*/, '/finish'))
  await page.getByRole('button', { name: 'Set up payouts' }).click()
  await page.getByText('A purse for each division').click()
  await page.getByRole('group', { name: 'Pro' }).getByLabel('Buy-in ($)').fill('10')
  await looksRight(page, 'payouts by division')
  await page.getByRole('button', { name: 'Save payouts' }).click()
  await expect(page.locator('.payouts')).toHaveCount(2)
  await expect(page.locator('.payouts').last()).toContainText('$10.00')
  // Every card is in, so nothing stands between this tap and the result.
  await page.getByRole('button', { name: 'Make results final' }).click()
  await expect(page.getByRole('heading', { name: 'Final results' })).toBeVisible()
  await page.getByRole('button', { name: 'Season standings' }).click()
  await expect(page.locator('.standings li')).toHaveCount(2)
  await page.getByRole('group', { name: 'Division' }).getByRole('button', { name: 'Pro' }).click()
  await expect(page.locator('.standings li')).toHaveCount(1)
  await looksRight(page, 'season by division')
})

test('fixes and clears out saved players without touching their scores', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('./#/season')
  await page.getByRole('button', { name: 'New season' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Season settings' })).toBeVisible()
  const night = async (count: number) => {
    await page.getByText('In order picked').click()
    await page.getByRole('button', { name: `Start with ${count}` }).click()
    await tap(page, 'Sweep', 5 * count)
    await expect(page.locator('.finished')).toBeVisible()
    await page.goto(page.url().replace(/\/score.*/, '/finish'))
    await page.getByRole('button', { name: 'Make results final' }).click()
    await expect(page.getByRole('heading', { name: 'Final results' })).toBeVisible()
  }
  const here = page.getByRole('group', { name: 'Who’s here' })
  await page.goto('./#/new/ladder?as=league')
  await addNames(page, 'Ana, Bne, Cal')
  await night(3)

  await page.goto('./#/new/ladder?as=league')
  for (const name of ['Ana', 'Cal']) await here.getByRole('button', { name }).click()
  await page.getByRole('button', { name: 'Edit or remove players' }).click()
  await looksRight(page, 'editing saved players')
  await page.getByRole('button', { name: 'Bne', exact: true }).click()
  await page.getByLabel('Name', { exact: true }).fill('cal')
  await expect(page.getByText('cal is already on your list.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await looksRight(page, 'editing one player')
  await page.getByLabel('Name', { exact: true }).fill('Ben')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ben', exact: true })).toBeVisible()
  // Removing someone who was picked for tonight unpicks them too.
  await page.getByRole('button', { name: 'Remove Cal' }).click()
  await expect(page.getByRole('button', { name: 'Start with 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Done editing' }).click()
  await expect(here.getByRole('button')).toHaveText(['Ana', 'Ben'])

  // The season still has everyone, with the fixed name.
  await page.goto('./#/')
  await page.getByRole('button', { name: /season/ }).click()
  // All tied, so in no set order.
  await expect(page.locator('.standings li')).toHaveCount(3)
  for (const name of ['Ana', 'Ben', 'Cal']) await expect(page.locator('.standings li', { hasText: name })).toBeVisible()
  // Repeating that night doesn't bring back someone who was removed.
  await page.goto('./#/')
  await page.getByRole('button', { name: /^Repeat / }).click()
  await expect(here.getByRole('button')).toHaveText(['Ana', 'Ben'])
  await expect(page.getByRole('button', { name: 'Start with 2' })).toBeVisible()
  // Cal shows up after all, and carries on where they left off.
  await addNames(page, 'cal')
  await night(3)
  await page.getByRole('button', { name: 'Season standings' }).click()
  await expect(page.locator('.standings li')).toHaveCount(3)
  await expect(page.locator('.standings li', { hasText: 'Cal' })).toContainText('2 nights')
})
