import AxeBuilder from '@axe-core/playwright'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { googleCode } from '../cloud.mjs'
import { checkLayout, start, tap } from '../util'

/** Stands in for Google's account chooser: sends the browser straight back, as a tap there would. */
async function googleAs(ctx: BrowserContext, sub: string, answer = 'yes') {
  await ctx.route('**/api/auth/start/**', async (route) => {
    const res = await route.fetch({ maxRedirects: 0 })
    const google = res.headers().location ?? ''
    const q = new URL(google).searchParams
    const back = new URL(q.get('redirect_uri') ?? '')
    back.searchParams.set('state', q.get('state') ?? '')
    if (answer === 'yes') back.searchParams.set('code', googleCode({ sub, name: 'Dana Director', email: 'dana@example.com' }, google))
    else back.searchParams.set('error', 'access_denied')
    return route.fulfill({ status: 302, headers: { ...res.headers(), location: back.href } })
  })
}
async function signIn(page: Page) {
  await page.goto('./#/account')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page.getByRole('heading', { name: 'Dana Director' })).toBeVisible()
}
const eventId = (page: Page) => /#\/e\/([^/]+)/.exec(page.url())?.[1] ?? ''

test('spectators follow by link, even after the scorer leaves', async ({ page, context, browser }) => {
  await start(page, 'ladder', ['Ana', 'Ben'], 'league')
  await tap(page, 'Make', 3)
  await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible()
  const id = eventId(page)
  const fan = await (await browser.newContext()).newPage()
  await fan.goto(`./l/${id}`)
  await expect(fan.locator('.standings li').first()).toContainText('3')
  await tap(page, 'Make')
  await expect(fan.locator('.standings li').first()).toContainText('4')
  await expect(fan.getByRole('button', { name: 'Manage' })).toHaveCount(0)
  await context.close()
  const late = await (await browser.newContext()).newPage()
  await late.goto(`./l/${id}`)
  await expect(late.locator('.standings li').first()).toContainText('4')
})

test('scores made with no signal send themselves later', async ({ page, context, browser }) => {
  await start(page, 'ladder', ['Ana', 'Ben'], 'league')
  await tap(page, 'Make')
  await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible()
  const id = eventId(page)
  await context.setOffline(true)
  await tap(page, 'Make', 2)
  await page.waitForTimeout(300)
  // Leave the event first: the send must not depend on having it open.
  await page.evaluate(() => { location.hash = '#/' })
  await expect(page.getByRole('heading', { name: 'Disc Putt Score' })).toBeVisible()
  await context.setOffline(false)
  const fan = await (await browser.newContext()).newPage()
  await fan.goto(`./#/live/${id}`)
  await expect(fan.locator('.standings li').first()).toContainText('3', { timeout: 25_000 })
})

test('sign in on two phones and run the same league from both', async ({ page, context, browser }) => {
  const dana = `dana${Date.now()}${Math.random()}`
  await start(page, 'ladder', ['Ana', 'Ben'], 'league')
  await tap(page, 'Make', 2)
  await googleAs(context, dana)
  await signIn(page)
  await expect(page.getByText('Backed up.')).toBeVisible()

  const ctx = await browser.newContext()
  await googleAs(ctx, dana)
  const two = await ctx.newPage()
  await signIn(two)
  await two.getByRole('button', { name: 'Back' }).click()
  await two.locator('.format-row', { hasText: 'league' }).first().click()
  await two.locator('.card-row').click()
  await expect(two.locator('.now-prompt')).toHaveText('Putt 3 of 5')
  await tap(two, 'Make', 3)
  await two.goto('./#/players')
  await expect(two.getByRole('button', { name: 'Ana', exact: true })).toBeVisible()
  await two.getByLabel('Add players').fill('Cy')
  await two.getByRole('button', { name: 'Add', exact: true }).click()
  await two.goto('./#/account')
  await two.getByRole('button', { name: 'Sync now' }).click()
  await expect(two.getByText('Up to date')).toBeVisible()

  await page.goto('./#/account')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await page.goto('./#/players')
  await expect(page.getByRole('button', { name: 'Cy', exact: true })).toBeVisible()

  // Clearing a borrowed phone leaves the account alone.
  await two.getByRole('button', { name: 'Sign out', exact: true }).click()
  await two.getByRole('button', { name: 'Sign out and clear this phone' }).click()
  await expect(two.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  await two.goto('./#/players')
  await expect(two.getByText('Your regulars go here.')).toBeVisible()
})

test('results follow a player', async ({ page }) => {
  await start(page, 'ladder', ['Ana'], 'league')
  await tap(page, 'Sweep', 5)
  const id = eventId(page)
  await page.goto(`./#/e/${id}/board`)
  await page.locator('.standings button').first().click()
  await page.getByRole('button', { name: 'This is me' }).click()
  await page.goto(`./#/e/${id}/finish`)
  await page.getByRole('button', { name: 'Make results final' }).click()
  await page.waitForTimeout(2500)
  await page.goto('./#/account')
  await expect(page.locator('.stats')).toContainText('100%')
  await expect(page.getByRole('button', { name: /1 of 1/ })).toBeVisible()
  for (const [width, height] of [[320, 568], [430, 932]] as const) {
    await page.setViewportSize({ width, height })
    await checkLayout(page, `account ${width}`)
  }
})

test('sign-in problems are explained, and pages are accessible', async ({ page, context }) => {
  await googleAs(context, 'nobody', 'no')
  await page.goto('./#/account')
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([])
  }
  await checkLayout(page, 'signed out')
  await page.setViewportSize({ width: 320, height: 568 })
  await checkLayout(page, 'signed out 320')
  await page.goto('./#/')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await checkLayout(page, 'home 320')
  await page.goto('./#/account')
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await expect(page.getByRole('alert')).toContainText('cancelled')
  await page.goto('./#/live/0000000000ZZ')
  await expect(page.getByText('Nothing here yet')).toBeVisible()
})

test('a push message shows a notification', async ({ playwright, baseURL }) => {
  // The trimmed headless browser has no notifications; the full one does.
  const browser = await playwright.chromium.launch({ channel: 'chromium' })
  const context = await browser.newContext({ baseURL: baseURL ?? '', permissions: ['notifications'] })
  const page = await context.newPage()
  await page.goto('./')
  await page.evaluate(() => navigator.serviceWorker.ready)
  const cdp = await context.newCDPSession(page)
  const registered = new Promise<string>((done) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { const r = e.registrations[0]; if (r) done(r.registrationId) }))
  await cdp.send('ServiceWorker.enable')
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId: await registered, data: JSON.stringify({ title: 'You’re up', body: 'Station 2', path: '/live/X', tag: 't' }) })
  await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => `${n.title}: ${n.body}`))).toEqual(['You’re up: Station 2'])
  await browser.close()
})

test('opens again from the home screen, online or off', async ({ page, context }) => {
  await page.goto('./some/page')
  await expect(page.getByText('Page not found')).toBeVisible()
  expect(page.url()).toContain('/#/some/page')
  await page.goto('./#/settings')
  await expect(page.getByText('Ready to use with no signal.')).toBeVisible()
  for (const offline of [false, true]) {
    await context.setOffline(offline)
    for (const path of ['./', './index.html']) {
      await page.goto('about:blank')
      await page.goto(path)
      await expect(page.getByRole('heading', { name: 'Disc Putt Score' })).toBeVisible()
    }
  }
})

test('people who join by QR code can be added as players', async ({ page, browser }) => {
  await start(page, 'ladder', ['Ana', 'Ben'], 'league')
  await expect(page.getByRole('button', { name: /^Live/ })).toBeVisible()
  const id = eventId(page)
  await page.goto(`./#/e/${id}/share`)
  await page.getByText('Score', { exact: true }).click()
  const code = await page.locator('.code').innerText()

  // The scorer's code, with a name typed in.
  const marcus = await (await browser.newContext()).newPage()
  await marcus.goto(`./#/join?c=${code}`)
  await expect(marcus.getByRole('button', { name: 'Enter your name to play' })).toBeDisabled()
  await marcus.getByRole('textbox', { name: 'Your name' }).fill('Marcus')
  await checkLayout(marcus, 'join')
  await marcus.getByRole('button', { name: 'Join to score' }).click()
  await expect(marcus.getByText('Asked to play as Marcus.')).toBeVisible()

  // The watch link, which opens straight to the board.
  const priya = await (await browser.newContext()).newPage()
  await priya.goto(`./l/${id}`)
  await priya.getByRole('button', { name: 'Ask to play' }).click()
  await priya.getByLabel('Your name').fill('Priya')
  await priya.locator('.sheet, dialog').getByRole('button', { name: 'Ask to play' }).click()
  await expect(priya.getByText('Asked to play as Priya.')).toBeVisible()
  // It waits for the scorer, even with the phone that asked gone.
  await priya.context().close()

  await page.getByRole('button', { name: /2 people want to play/ }).click()
  await expect(page.getByRole('button', { name: 'Marcus' })).toHaveAttribute('aria-pressed', 'true')
  await checkLayout(page, 'add players')
  await page.getByRole('button', { name: 'Check in 2' }).click()
  await expect(page.getByRole('heading', { name: 'Players 4' })).toBeVisible()
  await expect(page.getByText(/asking/)).toHaveCount(0)
  await marcus.getByRole('button', { name: 'Board' }).click()
  await expect(marcus.locator('.standings')).toContainText('Marcus')
  await expect(marcus.getByText('Asked to play')).toHaveCount(0)
  await marcus.locator('.standings li', { hasText: 'Marcus' }).click()
  await expect(marcus.getByRole('button', { name: 'This isn’t me' })).toBeVisible()
  // On the scoring screen, where there's no banner, a message says so.
  await page.goto(`./#/e/${id}`)
  await page.locator('.card-row').first().click()
  const zed = await (await browser.newContext()).newPage()
  await zed.goto(`./#/join?c=${code}`)
  await zed.getByRole('textbox', { name: 'Your name' }).fill('Zed')
  await zed.getByRole('button', { name: 'Join to score' }).click()
  await expect(page.getByText('Zed wants to play. Add them in Manage.')).toBeVisible()
  // They're on this phone's roster next week too.
  await page.goto('./#/new/ladder?as=league')
  await expect(page.getByRole('button', { name: 'Priya' })).toBeVisible()
})
