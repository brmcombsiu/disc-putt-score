import AxeBuilder from '@axe-core/playwright'
import pkg from '../package.json' with { type: 'json' }
import { expect, test, type Page } from '@playwright/test'
import { checkLayout, start, tap } from './util'

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e })
  // Never bother the real public relays from a test run.
  await page.routeWebSocket((u) => u.hostname !== 'localhost', (ws) => ws.close())
})
const MAIN_SITE = 'https://disc-putt-score.brmcombsiu.workers.dev/'
const lead = (page: Page) => page.locator('.standings li').first()

test('ladder: score, undo, correct, reload, finish', async ({ page }) => {
  await start(page, 'ladder', ['Ana', 'Ben'])
  await expect(page.locator('.now-player')).toHaveText('Ana')
  await tap(page, 'Make', 3)
  await tap(page, 'Miss', 2)
  await expect(page.locator('.now-player')).toHaveText('Ben')
  await tap(page, 'Sweep')
  await expect(page.locator('.players')).toContainText('5')
  await expect(page.locator('.now-where')).toContainText('Station 2')

  // Undoing the sweep removes all five and returns to Ben.
  await page.getByRole('button', { name: 'Undo Ben’s sweep' }).click()
  await expect(page.locator('.now-player')).toHaveText('Ben')
  await expect(page.locator('.now-prompt')).toHaveText('Putt 1 of 5')
  await tap(page, 'Make', 5)

  await page.reload()
  await expect(page.locator('.now-where')).toContainText('Station 2')

  await page.getByRole('button', { name: 'Scorecard' }).click()
  await page.getByRole('button', { name: 'Correct Station 1, 3' }).click()
  await page.getByRole('group', { name: 'Ana, putt 4' }).getByText('Make').click()
  await page.getByRole('button', { name: 'Save correction' }).click()
  await expect(page.locator('.players li').first()).toContainText('4')

  for (let i = 0; i < 8; i++) await tap(page, 'Sweep')
  await expect(page.locator('.finished')).toBeVisible()
  await page.getByRole('button', { name: 'See the board' }).click()
  await expect(lead(page)).toContainText('Ben')
  await expect(lead(page)).toContainText('75')
  await page.getByRole('button', { name: 'Finish and payouts' }).click()
  await page.getByRole('button', { name: 'Set up payouts' }).click()
  await page.getByRole('button', { name: 'Save payouts' }).click()
  await expect(page.locator('.payouts')).toContainText('$10.00')
  await page.getByRole('button', { name: 'Make results final' }).click()
  await expect(page.getByRole('heading', { name: 'Final results' })).toBeVisible()
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: /History/ }).click()
  await expect(page.locator('.history')).toContainText('Ana: Station 1, putt 4, make (correction)')
})

for (const preset of ['bowling', 'race', 'skins', 'stroke', 'sweep', 'match', 'medal18', 'putt', 'world', 'ring', 'doubles'])
  test(`${preset} plays to the end`, async ({ page }) => {
    await start(page, preset, preset === 'doubles' ? ['Ana', 'Ben', 'Cal', 'Dee'] : ['Ana', 'Ben'])
    const make = page.getByRole('button', { name: 'Make', exact: true })
    await expect(make).toBeVisible()
    await checkLayout(page, preset)
    // Ana makes everything, everyone else misses.
    for (let i = 0; i < 250 && (await make.isVisible()); i++) await tap(page, /Ana/.test(await page.locator('.now-player').innerText()) ? 'Make' : 'Miss')
    await expect(page.locator('.finished')).toBeVisible()
    await page.getByRole('button', { name: 'See the board' }).click()
    await expect(lead(page)).toContainText('Ana')
  })

test('league night: season, cards, withdrawal, custom rules saved', async ({ page }) => {
  await page.goto('./#/season')
  await page.getByRole('button', { name: 'New season' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Season settings' })).toBeVisible()
  await page.goto('./#/new/ladder?as=league')
  await page.getByLabel('Add a player by name').fill('A, B, C, D, E')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Change rules' }).click()
  // Exact, or it can match "Event name" on the screen being left.
  await page.getByLabel('Name', { exact: true }).first().fill('Club ladder')
  await page.getByText('Foot faults').click()
  await page.getByLabel('A foot fault').selectOption('zero-unit')
  await page.getByRole('button', { name: 'Use these rules' }).click()
  // Check-in survives the detour.
  await expect(page.getByRole('button', { name: 'Start with 5' })).toBeEnabled()
  await page.getByRole('button', { name: 'Save for next time' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Score on more than one phone').click()
  await page.getByRole('button', { name: 'Start with 5' }).click()
  await expect(page.locator('.card-row')).toHaveCount(2)
  await page.locator('.card-row').first().click()
  await page.getByRole('button', { name: 'Foot fault' }).click()
  await tap(page, 'Make')
  await expect(page.locator('.now-prompt')).toHaveText('Putt 1 of 5')
  await page.getByRole('button', { name: 'Back to the event' }).click()
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'E', exact: true }).click()
  await page.getByText('Still playing').click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: /^Finish/ }).click()
  await page.getByRole('button', { name: 'Make results final' }).click()
  await page.getByRole('button', { name: 'Make final anyway' }).click()
  await page.getByRole('button', { name: 'Season standings' }).click()
  // Only the one who putted earns points.
  await expect(page.locator('.standings li')).toHaveCount(1)
  await page.goto('./#/')
  await expect(page.getByRole('button', { name: /Club ladder/ }).last()).toBeVisible()
})

test('bracket tournament runs to a champion', async ({ page }) => {
  await start(page, 'race', ['P1', 'P2', 'P3'], 'tournament')
  await page.getByRole('button', { name: 'Open the bracket' }).click()
  await page.locator('.match.ready').click()
  await page.getByRole('button', { name: / won$/ }).first().click()
  await page.locator('.match.ready').click()
  await page.getByRole('button', { name: 'Score this match' }).click()
  // isVisible() doesn't wait, so let the scorecard open first.
  const sweep = page.getByRole('button', { name: 'Sweep', exact: true })
  await expect(sweep).toBeVisible()
  for (let i = 0; i < 40 && (await sweep.isVisible()); i++) {
    const first = (await page.locator('.players li').first().getAttribute('class'))?.includes('current')
    if (first) await tap(page, 'Sweep')
    else await tap(page, 'Miss', 4)
  }
  await page.getByRole('button', { name: 'See the board' }).click()
  await expect(page.locator('.champion')).toContainText('wins the bracket')
})

test('pools feed a bracket, and late arrivals join a card', async ({ page }) => {
  await page.goto('./#/new/race?as=tournament')
  await page.getByLabel('Add a player by name').fill('P1, P2, P3, P4')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('combobox', { name: /^Play/ }).selectOption('pools')
  await page.getByRole('button', { name: 'Start with 4' }).click()
  await expect(page.getByRole('heading', { name: 'Pool B' })).toBeVisible()
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: /^Bracket/ }).click()
  await page.getByRole('button', { name: 'Start with 4' }).click()
  await expect(page.locator('.match.ready')).toHaveCount(2)

  await start(page, 'ladder', ['A', 'B'])
  await expect(page.locator('.pad-main')).toBeVisible()
  await page.getByRole('button', { name: 'Back to the event' }).click()
  await expect(page.getByRole('heading', { name: '5-Station Ladder' })).toBeVisible()
  await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'Add players' }).click()
  await page.getByLabel('Add a player by name').fill('Zed')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Check in 1' }).click()
  await page.getByRole('button', { name: 'Cards', exact: true }).click()
  await expect(page.locator('.card-row')).toContainText('Zed')
})

test('results link opens with nothing on the phone', async ({ page, browser }) => {
  await start(page, 'ladder', ['Ana', 'Ben'])
  await tap(page, 'Make', 1)
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t } } }) })
  await page.getByRole('button', { name: /Open sharing/ }).click()
  await page.getByRole('button', { name: 'Send results link' }).click()
  const url = (await page.evaluate(() => (window as unknown as { copied: string }).copied)).split('\n').pop() ?? ''
  const other = await (await browser.newContext()).newPage()
  await other.goto(url)
  await expect(other.locator('.standings li').first()).toContainText('Ana')
})

test('works offline, and recovers after another app clears its cache', async ({ page, context }) => {
  await page.goto('./#/settings')
  await expect(page.getByText('Ready to use with no signal.')).toBeVisible()
  await page.reload()
  await context.setOffline(true)
  await start(page, 'ladder', ['Ana', 'Ben'])
  await tap(page, 'Make', 2)
  await page.reload()
  await expect(page.locator('.now-prompt')).toHaveText('Putt 3 of 5')
  await context.setOffline(false)

  // What Putter Test's service worker does when it updates.
  await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k) })
  await page.goto('./#/settings')
  await page.reload()
  await expect(page.getByText('Ready to use with no signal.')).toBeVisible()
  await context.setOffline(true)
  await page.goto('./#/events')
  await page.reload()
  await page.locator('.format-row').first().click()
  await expect(page.locator('.card-row')).toContainText('Station 1')
})

test('unknown paths on github.io land in the app', async ({ page }) => {
  // Same files, seen at the real address, so the redirect's host check runs.
  await page.route('https://someone.github.io/**', async (r) => {
    const { pathname } = new URL(r.request().url())
    const res = await page.request.get(new URL(pathname, 'http://localhost:' + (process.env.PORT ?? '4179')).href)
    await r.fulfill({ status: res.status(), body: await res.body(), contentType: res.headers()['content-type'] ?? '' })
  })
  await page.goto('https://someone.github.io/disc-putt-score/settings')
  await expect(page).toHaveURL('https://someone.github.io/disc-putt-score/#/settings')
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
})

test('shared rules can be saved, then deleted', async ({ page }) => {
  await page.goto('./#/new/ladder?as=league')
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { document.title = t } } }) })
  await page.getByRole('button', { name: 'Change rules' }).click()
  // Exact, or it can match "Event name" on the screen being left.
  await page.getByLabel('Name', { exact: true }).first().fill('Barn rules')
  await page.getByRole('button', { name: 'Use these rules' }).click()
  await page.getByRole('button', { name: 'Share rules' }).click()
  await expect(page).toHaveTitle(/#\/format\//)
  await page.goto(await page.title())
  await page.getByRole('button', { name: 'Save to my house rules' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Delete rules' }).click()
  await expect(page.getByRole('heading', { name: 'Party games' })).toBeVisible()
  await expect(page.getByText('Barn rules')).toHaveCount(0)
})

for (const mode of ['sizes 320 and 375', 'sizes 430 and sideways', 'dark colours', 'light colours'])
  test(`every screen: ${mode}`, async ({ page }) => {
    test.setTimeout(80_000)
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: mode.startsWith('light') ? 'light' : 'dark' })
    await start(page, 'sweep', ['Alexandria Featherstonehaugh', 'Ben', 'Cal'])
    await tap(page, 'Make', 2)
    const score = page.url().split('#')[1] ?? ''
    const e = score.split('/score')[0]
    const screens = ['/', '/new/ladder?as=league', '/new/ladder?as=league&edit=1', '/new/race?as=tournament', e, `${e}/board`, `${e}/share`, `${e}/manage`, `${e}/review`, `${e}/finish`, `${e}/board?tv=1`, '/players', '/season', '/settings', '/join', '/events', '/account', score]
    const problems: string[] = []
    for (const s of screens) {
      await page.goto(`./#${s}`)
      await page.locator('h1').first().waitFor()
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true }))
      if (mode.startsWith('sizes')) {
        for (const [width, height] of mode.includes('320') ? [[320, 568], [375, 667]] as const : [[430, 932], [667, 375]] as const) {
          await page.setViewportSize({ width, height })
          await checkLayout(page, `${s} at ${width}`).catch((x: Error) => problems.push(x.message))
        }
      } else {
        const axe = await new AxeBuilder({ page }).analyze()
        problems.push(...axe.violations.map((v) => `${s} ${v.id}: ${v.nodes.slice(0, 2).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`))
      }
    }
    expect(problems).toEqual([])
  })

test('newcomers see what the app is and how to start', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByText('Pick a game below.')).toBeVisible()
  await expect(page.getByText(/Every game here is customizable/)).toBeVisible()
  await expect(page.getByText(`Version ${pkg.version}`)).toBeVisible()
  await start(page, 'ladder', ['Ana', 'Ben'])
  await tap(page, 'Make')
  await page.goto('./#/')
  await expect(page.getByText('How to get started')).toBeVisible()
  await expect(page.getByText('Pick a game below.')).toBeHidden()
  await page.goto('./#/settings')
  await expect(page.getByText(`version ${pkg.version}`)).toBeVisible()
})

test('sign in leads to the main app, with a way to bring your scores', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: 'Sign in' }).click()
  const main = page.getByRole('link', { name: 'Open the main app' })
  await expect(main).toHaveAttribute('href', MAIN_SITE)
  await expect(page.getByRole('button', { name: 'Save my file' })).toHaveCount(0)

  await start(page, 'ladder', ['Ana', 'Ben'])
  await tap(page, 'Make')
  await page.goto('./#/account')
  await expect(main).toBeVisible()
  await page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: undefined }); Object.defineProperty(navigator, 'share', { value: undefined }) })
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save my file' }).click()
  expect((await file).suggestedFilename()).toMatch(/^disc-putt-score-backup-.*\.json$/)
})
