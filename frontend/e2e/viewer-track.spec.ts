import { expect, test as base } from './fixture'
import { openQuiet, putInto, scriptOf, type Script } from './script'

type Made = typeof import('../src/features/viewer/track')
type Track = ReturnType<Made['createTrack']>

declare global {
  interface Window {
    tracking: Made
    track: Track
    /** The photos the track told of, one after the other. */
    seen: string[]
  }
}

// The row of photos by itself, for whatever is to be put into the one that is
// looked at.

const test = base.extend<object, { scripts: [Script, Script] }>({
  scripts: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
    async ({}, provide) => provide([await scriptOf('photos/index.ts'), await scriptOf('features/viewer/track.ts')]),
    { scope: 'worker' },
  ],
})

test('it tells of each photo once it is looked at, and of none on the way back', async ({ page, server, scripts: [store, tracking] }) => {
  await openQuiet(page)
  await putInto(page, server, 'store', store)
  await putInto(page, server, 'tracking', tracking)
  const ids = await page.evaluate(async () => {
    const view = window.store.photos.view('library')
    await new Promise<void>((done) => {
      const look = () => {
        if (view.state().list) view.look(0, 1)
        if (view.photos(0) && view.photos(1)) done()
      }
      view.watch(look)
      view.watchMonths(look)
      look()
    })
    const dialog = document.createElement('dialog')
    const [ground, row, chrome, strip] = ['', '', '', ''].map(() => dialog.appendChild(document.createElement('div')))
    if (!ground || !row || !chrome || !strip) throw new Error('nothing to put it in')
    document.body.append(dialog)
    const none = () => undefined
    const below = { cover: none, bring: none, spotOf: none, pictureOf: none, lift: none, focus: none }
    const urls = { push: none, replace: none, leave: none, home: none }
    const clock = { now: () => performance.now(), after: () => () => {} }
    const track = window.tracking.createTrack({ dialog, ground, row, chrome, strip }, view, below, urls, clock, () => {})
    window.track = track
    window.seen = []
    track.watch(() => window.seen.push(track.current()?.photo?.id ?? 'none'))
    track.open(0)
    const [first] = window.seen
    track.step(1)
    // What the buttons do is no other photo
    track.bare(true)
    track.step(-1)
    track.close()
    // At once, and not only when it is back in the list
    return { first, second: window.seen[1], all: [...window.seen] }
  })
  expect(ids.first).toBeDefined()
  expect(ids.second).toBeDefined()
  expect(ids.second).not.toBe(ids.first)
  expect(ids.all).toEqual([ids.first, ids.second, ids.first, 'none'])
})
