import { expect, type Page } from '@playwright/test'

export async function start(page: Page, preset: string, names: string[], as = 'casual') {
  await page.goto(`./#/new/${preset}?as=${as}`)
  await page.getByLabel('Add a player by name').fill(names.join(', '))
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: `Start with ${names.length}` }).click()
}
/** Real taps are at least this far apart; faster ones are treated as accidental. */
export async function tap(page: Page, name: string, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.getByRole('button', { name, exact: true }).click()
    await page.waitForTimeout(150)
  }
}
export async function checkLayout(page: Page, where: string) {
  const bad = await page.evaluate(() => {
    const out: string[] = []
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth}px wide`)
    const modal = document.querySelector('dialog[open]')
    for (const el of (modal ?? document).querySelectorAll('button, a[href], input, select, summary')) {
      if (el.closest('.sr') || el.matches('.sr, input[type=radio], .link')) continue
      const target = el.matches('input[type=checkbox]') ? (el.closest('label') as Element) : el
      const r = target.getBoundingClientRect()
      if (!r.width) continue
      if (r.height < 47.5 || r.width < 47.5) out.push(`${el.tagName} "${el.textContent?.slice(0, 30)}" is ${Math.round(r.width)}x${Math.round(r.height)}`)
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`${el.tagName} "${el.textContent?.slice(0, 30)}" runs off the side`)
    }
    return out
  })
  expect(bad, where).toEqual([])
}
