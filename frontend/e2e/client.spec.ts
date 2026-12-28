import type { Page } from '@playwright/test'
import type { Month } from '../src/api/gen/server'
import { skeletonOf, test } from './client'
import { expect, leaveOut } from './fixture'

const monthOf = (page: Page, key: string, name: string, version: string): Promise<Month> =>
  page.evaluate(([k, n, v]) => window.client.month(k as 'library', n, v), [key, name, version] as const)

/** The code month fails with, or what it gives. */
const failure = (page: Page, name: string, version: string) =>
  page.evaluate(
    async ([n, v]) => {
      try {
        await window.client.month('library', n, v)
        return 'none'
      } catch (error) {
        return error instanceof window.client.Failed ? error.code : String(error)
      }
    },
    [name, version] as const,
  )

const countOf = (ratios: string) => Buffer.from(ratios, 'base64').length

test('the skeleton and every month are read, and fit together', async ({ client }) => {
  const { months, pictures } = await skeletonOf(client, 'library')
  expect(months.length).toBeGreaterThan(10)
  let photos = 0
  for (const { month, version, days, ratios } of months) {
    const count = countOf(ratios)
    photos += count
    expect(days.reduce((sum, [, n]) => sum + n, 0)).toBe(count)
    const content = await monthOf(client, 'library', month, version)
    for (const [name, list] of Object.entries(content)) expect(list, name).toHaveLength(count)
    // The first day of the skeleton is the one of the first photo
    expect(new Date(content.taken[0] ?? 0).toISOString()).toContain(`${month}-${String(days[0]?.[0]).padStart(2, '0')}`)
  }
  expect(photos).toBe(420)

  const [first] = months
  if (!first) throw new Error('no month')
  const { ids, thumbhashes } = await monthOf(client, 'library', first.month, first.version)
  for (const size of ['thumb', 'preview'] as const) {
    const width = await client.evaluate(
      async ([s, id, p, hash]) => {
        const image = new Image()
        image.src = window.client.pictureURL(s, id, p, hash)
        await image.decode()
        return image.naturalWidth
      },
      [size, ids[0] ?? '', pictures, thumbhashes[0] ?? ''] as const,
    )
    expect(width).toBeGreaterThan(0)
  }
})

test('every kind of view is read', async ({ client }) => {
  for (const key of ['loved', 'video', 'recent', 'place:Ostmere', 'area:-180,-90,180,90']) {
    const [first] = (await skeletonOf(client, key)).months
    if (!first) throw new Error(`nothing in ${key}`)
    const { ids } = await monthOf(client, key, first.month, first.version)
    expect(ids, key).toHaveLength(countOf(first.ratios))
  }
  // The slash is part of the name, and the server knows of no such place
  expect((await skeletonOf(client, 'place:No/Where?')).months).toEqual([])
})

test('an old version is refused by its code', async ({ client, problems }) => {
  const [first] = (await skeletonOf(client, 'library')).months
  expect(await failure(client, first?.month ?? '', '0'.repeat(32))).toBe('old_version')
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 409 (Conflict)')
})

test('no answer, half of one and one of someone else have a code as well', async ({ client, problems }) => {
  for (const answer of ['none', '{"ids":[', '<html>not minifoto</html>']) {
    await client.route('**/api/view/library/2031-04?v=1', (route) =>
      answer === 'none' ? route.abort() : route.fulfill({ body: answer }),
    )
    expect(await failure(client, '2031-04', '1'), answer).toBe('no_answer')
    await client.unroute('**/api/view/library/2031-04?v=1')
  }
  await client.route('**/api/view/library/2031-04?v=1', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }))
  expect(await failure(client, '2031-04', '1')).toBe('no_answer')
  leaveOut(problems, 'console: Failed to load resource: net::ERR_FAILED')
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 502 (Bad Gateway)')
})

test('a request that is given up is not a failure', async ({ client }) => {
  const reason = await client.evaluate(async () => {
    const stop = new AbortController()
    const asked = window.client.skeleton('library', stop.signal)
    stop.abort('left the page')
    try {
      await asked
      return 'none'
    } catch (error) {
      return error
    }
  })
  expect(reason).toBe('left the page')
})

test('what is large comes in gzip', async ({ client, server }) => {
  const [first] = (await skeletonOf(client, 'library')).months
  const month = client.waitForResponse((r) => r.url().includes('/api/view/library/'))
  await monthOf(client, 'library', first?.month ?? '', first?.version ?? '')
  expect(await (await month).headerValue('content-encoding')).toBe('gzip')
  const script = client.waitForResponse((r) => r.url().startsWith(`${server}assets/index-`) && r.url().endsWith('.js'))
  await client.goto('collection')
  expect(await (await script).headerValue('content-encoding')).toBe('gzip')
})

test('a list that was not read yet is told from one without photos', async ({ client }) => {
  await client.route('**/api/view/library', (route) => route.fulfill({ json: { ready: false, pictures: '0', months: [] } }))
  expect(await client.evaluate(async () => (await window.client.skeleton('library')) === undefined)).toBe(true)
})

test.describe('the build in an answer', () => {
  const old = '0000000000000000'
  const other = '1111111111111111'

  /** Has the answers name builds, as one kept by the browser does, and counts how often the server is asked for its own. */
  async function pretend(page: Page) {
    const seen = { month: old, status: undefined as string | undefined, reachable: true, asked: 0 }
    await skeletonOf(page, 'library')
    await page.route('**/api/view/**', (route) =>
      route.fulfill({ json: { ids: [] }, headers: { 'x-minifoto-build': seen.month } }),
    )
    await page.route('**/api/status', async (route) => {
      seen.asked++
      if (!seen.reachable) return route.abort()
      const response = await route.fetch()
      const headers = { ...response.headers(), ...(seen.status && { 'x-minifoto-build': seen.status }) }
      return route.fulfill({ response, headers })
    })
    await page.evaluate(() => {
      window.told = []
      window.asking = []
      const real = window.fetch
      window.fetch = (...args) => {
        const answer = real(...args)
        if (args[0] === 'api/status') window.asking.push(answer)
        return answer
      }
      window.client.onAnotherBuild((named) => window.told.push(named))
    })
    return seen
  }

  /**
   * Reads months, and tells which builds were told of once the server has
   * answered. It is asked for its build before a month is there, so all that
   * was asked is known by then, however long the answer takes.
   */
  const ask = (page: Page, times: number) =>
    page.evaluate(async (n) => {
      await Promise.all(Array.from({ length: n }, (_, i) => window.client.month('library', '2031-04', String(i))))
      await Promise.allSettled(window.asking)
      // What waits for the answer goes on before a timer does
      await new Promise((done) => setTimeout(done))
      return window.told
    }, times)

  test('is asked for again once, and is no news when only the answer is old', async ({ client }) => {
    const seen = await pretend(client)
    expect(await ask(client, 20)).toEqual([])
    expect(await ask(client, 5)).toEqual([])
    expect(seen.asked).toBe(1)
  })

  test('is told of with every answer when the server has another', async ({ client }) => {
    const seen = await pretend(client)
    seen.month = seen.status = other
    expect(await ask(client, 1)).toEqual([other])
    expect(await ask(client, 2)).toEqual([other, other, other])
    expect(seen.asked).toBe(1)
  })

  test('is asked for again when the server could not be reached', async ({ client, problems }) => {
    const seen = await pretend(client)
    seen.month = seen.status = other
    seen.reachable = false
    expect(await ask(client, 3)).toEqual([])
    seen.reachable = true
    expect(await ask(client, 1)).toEqual([other])
    expect(seen.asked).toBe(2)
    leaveOut(problems, 'console: Failed to load resource: net::ERR_FAILED')
  })
})
