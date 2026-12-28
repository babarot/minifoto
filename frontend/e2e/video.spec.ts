import { expect, test } from './fixture'
import { large, middle, viewer } from './viewer'
import { about, goesOn, openVideo } from './video'

test('a video plays by itself, in its place and without sound, over its picture', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  expect(await about(page)).toMatchObject({ paused: false, muted: true, playsInline: true, loop: true })
  expect((await about(page)).duration).toBeCloseTo(6, 0)
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  // Exactly over it
  const spots = await viewer(page).locator('video').evaluate((e) => [e, e.parentElement as Element].map((one) => JSON.stringify(one.getBoundingClientRect())))
  expect(spots[0]).toBe(spots[1])
  // And not below it, though the picture may have come later
  const above = await viewer(page).locator('video').evaluate((e) => {
    const all = [...(e.parentElement?.children ?? [])] as HTMLElement[]
    for (const one of all) one.style.pointerEvents = 'auto'
    // What is painted last is the first of them
    return document.elementsFromPoint(innerWidth / 2, innerHeight / 2).filter((one) => all.includes(one as HTMLElement)).map((one) => one.tagName)
  })
  expect(above.length).toBeGreaterThan(1)
  expect(above[0]).toBe('VIDEO')
})

test('its buttons have names, and Tab leads to each', async ({ page, words, isMobile, browserName }) => {
  await openVideo(page, words)
  await goesOn(page)
  const button = (name: string) => viewer(page).getByRole('button', { name, exact: true })
  await expect(button(words.sound)).toHaveAttribute('aria-pressed', 'false')
  await expect(button(words.pause)).toBeVisible()
  await expect(viewer(page).getByRole('slider', { name: words.position })).toHaveAttribute('aria-valuetext', /^0:0\d \/ 0:06$/)
  // A phone has no Tab, and Safari on a Mac leaves the buttons out of it unless it is told not to
  if (isMobile || browserName === 'webkit') return
  const names: (string | null | undefined)[] = []
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press('Tab')
    names.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
  }
  expect(names).toEqual([words.close, words.sound, words.previous, words.next, words.pause, words.position, words.save])
})

test('a photo has none of them', async ({ page, words }) => {
  await openVideo(page, words)
  await expect(viewer(page).getByRole('slider')).toHaveCount(1)
  await page.keyboard.press('ArrowRight')
  await expect(viewer(page).getByRole('slider')).toHaveCount(0)
  await expect(viewer(page).getByRole('button', { name: words.sound, exact: true })).toHaveCount(0)
})
