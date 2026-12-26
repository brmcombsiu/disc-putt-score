import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { tap } from './util'

const root = new URL('..', import.meta.url).pathname
const NEXT = '99.0.0'

const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)) })
})

/** Turns a copy of the build into the next version, as a deploy would: new script name, new start page, new worker. */
async function publishNext(dir: string) {
  const html = await readFile(join(dir, 'index.html'), 'utf8')
  const entry = /assets\/(index-[\w-]+\.js)/.exec(html)?.[1] ?? ''
  const next = entry.replace('index-', 'index-next')
  const js = await readFile(join(dir, 'assets', entry), 'utf8')
  expect(js).toContain(pkg.version)
  await writeFile(join(dir, 'assets', entry), js.replaceAll(pkg.version, NEXT))
  await rename(join(dir, 'assets', entry), join(dir, 'assets', next))
  await writeFile(join(dir, 'index.html'), html.replaceAll(entry, next))
  // Files split from the main script point back at it.
  for (const f of await readdir(join(dir, 'assets'))) {
    if (!f.endsWith('.js')) continue
    const text = await readFile(join(dir, 'assets', f), 'utf8')
    if (text.includes(entry)) await writeFile(join(dir, 'assets', f), text.replaceAll(entry, next))
  }
  const sw = await readFile(join(dir, 'sw.js'), 'utf8')
  await writeFile(join(dir, 'sw.js'), sw.replaceAll(entry, next))
}

/** The same checks for both versions of the app, each on its own server so a new version can be published mid-test. */
export function updateTests(script: string, build: string, path: string) {
  test.describe('a new version', () => {
    let dir = ''
    let server: ChildProcess
    let url = ''
    test.beforeEach(async ({ page }) => {
      page.on('pageerror', (e) => { throw e })
      await page.routeWebSocket((u) => u.hostname !== 'localhost', (ws) => ws.close())
      dir = await mkdtemp(join(tmpdir(), 'putt-'))
      await cp(join(root, build), dir, { recursive: true })
      const port = await freePort()
      url = `http://localhost:${port}${path}`
      server = spawn('node', [join(root, 'e2e', script)], { env: { ...process.env, PORT: String(port), DIST: dir }, stdio: ['ignore', 'pipe', 'inherit'] })
      await new Promise((done) => server.stdout?.once('data', done))
      await page.goto(`${url}#/settings`)
      await expect(page.getByText('Ready to use with no signal.')).toBeVisible()
    })
    test.afterEach(async () => {
      server.kill()
      await rm(dir, { recursive: true, force: true })
    })
    const newWorker = (page: Page) => expect.poll(() => page.evaluate(async () => {
      for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).some((r) => r.url.includes('index-next'))) return navigator.serviceWorker.controller?.state
      return ''
    }), { timeout: 15_000 }).toBe('activated')
    const openScore = async (page: Page) => {
      await page.goto(`${url}#/new/ladder?as=casual`)
      await page.getByLabel('Add a player by name').fill('Ana, Ben')
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      await page.getByRole('button', { name: 'Start with 2' }).click()
      await tap(page, 'Make', 3)
    }
    const look = (page: Page) => page.evaluate(async () => { await (await navigator.serviceWorker.ready).update() })
    /** Playwright pages never really go to the background, so say so. */
    const show = (page: Page, state: string) => page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    const updated = (page: Page) => expect(page.getByText(`Updated to version ${NEXT}.`)).toBeVisible({ timeout: 15_000 })

    test('shows the first time the app is opened, with scores intact', async ({ page, context }) => {
      await openScore(page)
      await expect(page.locator('.now-prompt')).toHaveText('Putt 4 of 5')
      const score = page.url()
      await page.close()
      await publishNext(dir)
      const again = await context.newPage()
      let loads = 0
      again.on('load', () => { loads++ })
      await again.goto(score)
      await updated(again)
      await expect(again.locator('.now-prompt')).toHaveText('Putt 4 of 5')
      await tap(again, 'Make')
      await expect(again.locator('.now-prompt')).toHaveText('Putt 5 of 5')
      await again.waitForTimeout(1000)
      expect(loads).toBe(2)
      // The new version is stored too.
      await context.setOffline(true)
      await again.reload()
      await expect(again.locator('.now-prompt')).toHaveText('Putt 5 of 5')
      await again.goto(`${url}#/settings`)
      await expect(again.getByText(`version ${NEXT}`)).toBeVisible()
    })

    test('waits while someone is scoring, then arrives when the app leaves the screen', async ({ page }) => {
      await openScore(page)
      await publishNext(dir)
      await look(page)
      await newWorker(page)
      await tap(page, 'Make')
      await page.getByRole('button', { name: 'Ben' }).click()
      await page.waitForTimeout(600)
      await expect(page.locator('.now-player')).toHaveText('Ben')
      // Ben was picked out of turn, which only this screen knows.
      await show(page, 'hidden')
      await page.waitForTimeout(600)
      await show(page, 'visible')
      await expect(page.locator('.now-player')).toHaveText('Ben')
      await tap(page, 'Make', 5)
      await expect(page.locator('.now-player')).toHaveText('Ana')
      await expect(page.locator('.now-prompt')).toHaveText('Putt 5 of 5')
      await tap(page, 'Make')
      await expect(page.locator('.now-where')).toContainText('Station 2')
      await show(page, 'hidden')
      await updated(page)
      await expect(page.locator('.now-where')).toContainText('Station 2')
      await expect(page.locator('.players li').first()).toContainText('5')
    })

    test('never drops a half-filled form', async ({ page }) => {
      await page.goto(`${url}#/new/ladder?as=league`)
      await page.getByLabel('Add a player by name').fill('Ana, Ben')
      await page.getByRole('button', { name: 'Add', exact: true }).click()
      await page.getByLabel('Event name').fill('Barn night')
      await publishNext(dir)
      await look(page)
      await newWorker(page)
      await show(page, 'hidden')
      await page.waitForTimeout(600)
      await show(page, 'visible')
      await page.waitForTimeout(600)
      await expect(page.getByLabel('Event name')).toHaveValue('Barn night')
      await expect(page.getByRole('button', { name: 'Start with 2' })).toBeEnabled()
      await page.getByRole('button', { name: 'Back' }).click()
      await updated(page)
    })

    test('can be fetched from Settings', async ({ page, context }) => {
      const button = page.getByRole('button', { name: 'Check for updates' })
      await button.click()
      await expect(page.getByText(`You have the latest version, ${pkg.version}.`)).toBeVisible()
      await context.setOffline(true)
      await button.click()
      await expect(page.getByText('No signal. Connect, then check again.')).toBeVisible()
      await context.setOffline(false)
      await page.getByLabel('Your name').fill('Dana')
      await publishNext(dir)
      await button.click()
      await updated(page)
      await expect(page.getByLabel('Your name')).toHaveValue('Dana')
      await expect(page.getByText(`version ${NEXT}`, { exact: false }).first()).toBeVisible()
    })
  })
}
