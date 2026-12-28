import type { Page } from '@playwright/test'
import { expect, leaveOut, test } from './fixture'

/** Builds that no server has: a real one is made of the content of the UI. */
const old = '0000000000000000'
const older = '1111111111111111'

/**
 * Stands between the page and the server, and has it look like one with
 * another UI in it. What is undefined is left as the server answers it, so
 * that after an update the page and the API are the real ones.
 */
async function standBefore(page: Page, server: string) {
  const seen = {
    pageBuild: undefined as string | undefined,
    apiBuild: undefined as string | undefined,
    api: 'up' as 'up' | 'unreachable',
    /** Whether the files of the map are gone, as those of an old UI are. */
    mapGone: false,
    /** How often the page was opened, and the API asked. */
    opened: 0,
    asked: 0,
    onOpen: () => {},
  }
  await page.route(
    (url) => url.href.startsWith(server),
    async (route) => {
      const request = route.request()
      if (request.isNavigationRequest()) {
        seen.opened++
        seen.onOpen()
        const build = seen.pageBuild
        if (build === undefined) return route.continue()
        const response = await route.fetch()
        const html = await response.text()
        const body = html.replace(/(<meta name="minifoto-build" content=")[^"]*/, `$1${build}`)
        expect(body).not.toBe(html)
        return route.fulfill({ response, body })
      }
      if (request.url() === `${server}api/status`) {
        seen.asked++
        if (seen.api === 'unreachable') return route.abort()
        if (seen.apiBuild === undefined) return route.continue()
        const response = await route.fetch()
        return route.fulfill({ response, headers: { ...response.headers(), 'x-minifoto-build': seen.apiBuild } })
      }
      if (seen.mapGone && request.url().startsWith(`${server}assets/MapPage-`)) {
        return route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' }, body: '404 page not found' })
      }
      return route.continue()
    },
  )
  return seen
}

type Seen = Awaited<ReturnType<typeof standBefore>>

/** Playwright cannot hide a page, so it is told that it was shown again. */
const show = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

/** Shows the page again, which has to load it once more. */
async function showAndReload(page: Page, seen: Seen) {
  const { opened } = seen
  const loaded = page.waitForEvent('load')
  await show(page)
  await loaded
  expect(seen.opened).toBe(opened + 1)
}

/** Shows the page again, which has to ask the server and leave the page as it is. */
async function showAndStay(page: Page, seen: Seen) {
  const { opened, asked } = seen
  const asking = page.waitForRequest('**/api/status')
  await show(page)
  // Its headers are all the page waits for. There are none without a server
  await (await asking).response()
  expect(seen.asked).toBe(asked + 1)
  // With the answer there, the page would load again at once. This fails when
  // it goes away meanwhile
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)))
  expect(seen.opened).toBe(opened)
}

const notFound = 'console: Failed to load resource: the server responded with a status of 404 (Not Found)'
/** What Chromium says on the console. WebKit says nothing. */
const noAnswer = 'console: Failed to load resource: net::ERR_FAILED'

// These open a page that asks the API for nothing, so that only showing it
// again tells of an update

test('a page of the build in the server stays', async ({ page, server }) => {
  const seen = await standBefore(page, server)
  await page.goto('collection')
  await showAndStay(page, seen)
  await showAndStay(page, seen)
})

test('a page from before an update loads itself again, once', async ({ page, server, words }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = seen.apiBuild = old
  await page.goto('collection')
  await showAndStay(page, seen)

  // From here on everything is as the server answers it
  seen.pageBuild = seen.apiBuild = undefined
  await showAndReload(page, seen)
  await expect(page.locator('meta[name="minifoto-build"]')).not.toHaveAttribute('content', old)
  await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
  expect(page.url()).toBe(`${server}collection`)
  await showAndStay(page, seen)
  await showAndStay(page, seen)
})

test('a page that is still old after loading again does not go on', async ({ page, server }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = old
  await page.goto('collection')
  await showAndReload(page, seen)
  await showAndStay(page, seen)
  await showAndStay(page, seen)
})

test('two builds in turns load the page once for each', async ({ page, server }) => {
  const seen = await standBefore(page, server)
  seen.onOpen = () => {
    const odd = seen.opened % 2 === 1
    seen.pageBuild = odd ? old : older
    seen.apiBuild = odd ? older : old
  }
  await page.goto('collection')
  await showAndReload(page, seen)
  await showAndReload(page, seen)
  await showAndStay(page, seen)
  await showAndStay(page, seen)
})

for (const [name, breakIt] of [
  [
    'refuses to store',
    () => {
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
    },
  ],
  [
    'forgets what is stored',
    () => {
      Storage.prototype.setItem = () => {}
    },
  ],
  [
    'gives no storage at all',
    () => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError')
        },
      })
    },
  ],
] as const) {
  test(`a browser that ${name} keeps the old page`, async ({ page, server }) => {
    const seen = await standBefore(page, server)
    seen.pageBuild = old
    await page.addInitScript(breakIt)
    await page.goto('collection')
    await showAndStay(page, seen)
  })
}

test('an answer without a build changes nothing, and the next one is heard', async ({ page, server }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = old
  seen.apiBuild = ''
  await page.goto('collection')
  await showAndStay(page, seen)
  seen.pageBuild = seen.apiBuild = undefined
  await showAndReload(page, seen)
})

test('a server out of reach changes nothing, and is asked again', async ({ page, server, problems }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = old
  seen.api = 'unreachable'
  await page.goto('collection')
  await showAndStay(page, seen)
  leaveOut(problems, noAnswer)
  seen.api = 'up'
  seen.pageBuild = undefined
  await showAndReload(page, seen)
})

test('a page that does not know its build, as in development, asks nothing', async ({ page, server }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = ''
  await page.goto('collection')
  await show(page)
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)))
  expect(seen.asked).toBe(0)
  expect(seen.opened).toBe(1)
})

test('a page whose map is gone since an update loads itself again, and opens it', async ({ page, server, words, problems }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = seen.apiBuild = old
  await page.goto('collection')
  seen.pageBuild = seen.apiBuild = undefined
  seen.mapGone = true
  seen.onOpen = () => (seen.mapGone = false)
  await page.getByRole('link', { name: words.map }).click()
  await expect(page.getByRole('region', { name: words.map }).locator('canvas')).toBeVisible()
  expect(page.url()).toBe(`${server}map`)
  expect(seen.opened).toBe(2)
  await showAndStay(page, seen)
  leaveOut(problems, notFound)
})

for (const [name, from] of [
  ['opened from another page', 'collection'],
  ['opened by its URL', 'map'],
] as const) {
  test(`a map that stays gone loads the page again only once, ${name}`, async ({ page, server, words, problems }) => {
    const seen = await standBefore(page, server)
    seen.mapGone = true
    await page.goto(from)
    if (from === 'collection') await page.getByRole('link', { name: words.map }).click()
    await expect.poll(() => seen.asked).toBe(2)
    await showAndStay(page, seen)
    expect(seen.opened).toBe(2)
    leaveOut(problems, notFound)
  })
}

test('a map that cannot be loaded without a server leaves the page', async ({ page, server, words, problems }) => {
  const seen = await standBefore(page, server)
  await page.goto('collection')
  seen.mapGone = true
  seen.api = 'unreachable'
  await page.getByRole('link', { name: words.map }).click()
  await expect.poll(() => seen.asked).toBe(1)
  await showAndStay(page, seen)
  expect(seen.opened).toBe(1)
  leaveOut(problems, notFound)
  leaveOut(problems, noAnswer)
})

// These open the library, which reads its photos. Nobody has to come back to
// the page: the first answer tells of the update

test('an answer of an updated server loads the page again, once', async ({ page, server, words }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = old
  seen.onOpen = () => (seen.pageBuild = seen.opened === 1 ? old : undefined)
  await page.goto('./')
  await expect.poll(() => seen.opened).toBe(2)
  await expect(page.locator('meta[name="minifoto-build"]')).not.toHaveAttribute('content', old)
  await expect(page.getByRole('region', { name: words.photoCount(420) }).getByRole('button').first()).toBeVisible()
  // Only the page from before the update asked. Now it is asked because it is
  // shown again
  expect(seen.asked).toBe(1)
  await showAndStay(page, seen)
  expect(seen.opened).toBe(2)
})

test('answers of an updated server do not go on loading a page that stays old', async ({ page, server, words }) => {
  const seen = await standBefore(page, server)
  seen.pageBuild = old
  await page.goto('./')
  await expect.poll(() => seen.opened).toBe(2)
  await expect(page.getByRole('region', { name: words.photoCount(420) }).getByRole('button').first()).toBeVisible()
  // Each of the two asked once, because of the first answer it had
  await expect.poll(() => seen.asked).toBe(2)
  await showAndStay(page, seen)
  expect(seen.opened).toBe(2)
})
