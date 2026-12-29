import type { Page } from '@playwright/test'
import type { PhotoInfo } from '../src/api/gen/server'
import { skeletonOf, test } from './client'
import { expect, leaveOut } from './fixture'

interface Found extends PhotoInfo {
  id: string
  /** The URL of its preview. */
  preview: string
}

/** The latest photo or video whose file is of a type. */
async function find(page: Page, type: string): Promise<Found> {
  const { months, pictures } = await skeletonOf(page, 'library')
  for (const { month, version } of months) {
    const found = await page.evaluate(
      async ([name, v, p, wanted]) => {
        const { client } = window
        const { ids, thumbhashes } = await client.month('library', name, v)
        const all = await Promise.all(ids.map(async (id) => ({ id, ...(await client.photoInfo(id)) })))
        const i = all.findIndex((one) => one.type === wanted)
        const one = all[i]
        return one && { ...one, preview: client.pictureURL('preview', one.id, p, thumbhashes[i] ?? '') }
      },
      [month, version, pictures, type] as const,
    )
    if (found) return found
  }
  throw new Error(`no ${type}`)
}

/** How large the picture at a URL is, or nothing when the browser cannot show it. */
const sizeOf = (page: Page, url: string) =>
  page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    try {
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    } catch {
      return undefined
    }
  }, url)

const originalOf = (page: Page, id: string) => page.evaluate((i) => window.client.originalURL(i), id)

test('an original has every pixel of the photo', async ({ client }) => {
  const photo = await find(client, 'image/jpeg')
  expect(photo.name).toMatch(/^made-up-\d+\.jpg$/)
  expect(await sizeOf(client, await originalOf(client, photo.id))).toEqual([photo.width, photo.height])
})

test('a photo no browser shows still has a preview', async ({ client, problems }) => {
  const photo = await find(client, 'image/heic')
  expect(await sizeOf(client, await originalOf(client, photo.id))).toBeUndefined()
  const raw = await find(client, 'image/dng')
  expect(await sizeOf(client, await originalOf(client, raw.id))).toBeUndefined()
  for (const { preview } of [photo, raw]) expect(await sizeOf(client, preview)).toBeDefined()
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('a video plays, and goes on from another place', async ({ client }) => {
  const { id } = await find(client, 'video/webm')
  // Each step waits for what it is about, however long the machine takes
  const seen = await client.evaluate(async (i) => {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.loop = true
    // Told when it fails, since the code alone does not say what went wrong
    let step = 'starting'
    const failed = new Promise<never>((_, reject) => {
      video.addEventListener('error', () => {
        const { error, currentTime, readyState } = video
        reject(new Error(`the video fails while ${step}: ${error?.code} "${error?.message}", at ${currentTime}, ready ${readyState}`))
      })
    })
    const until = (name: string, good: () => boolean) =>
      Promise.race([
        failed,
        new Promise<void>((done) => {
          const look = () => good() && done()
          video.addEventListener(name, look)
          look()
        }),
      ])
    video.src = window.client.videoURL(i)
    document.body.append(video)
    await Promise.race([failed, video.play()])
    await until('timeupdate', () => video.currentTime > 0)
    step = 'going to another place'
    video.pause()
    video.currentTime = 4
    await until('seeked', () => !video.seeking)
    // WebKit on Linux still tells of the old place for a moment then
    for (let turn = 0; turn < 100 && Math.abs(video.currentTime - 4) > 0.04; turn++) await new Promise((done) => setTimeout(done, 20))
    const there = video.currentTime
    step = 'going on from there'
    await Promise.race([failed, video.play()])
    await until('timeupdate', () => video.currentTime !== there)
    return { there, width: video.videoWidth, height: video.videoHeight, duration: video.duration }
  }, id)
  expect(seen.there).toBeCloseTo(4, 1)
  expect(seen).toMatchObject({ width: 320, height: 180 })
  expect(seen.duration).toBeCloseTo(6, 0)
})

test('a part of a video is what it says', async ({ client, problems }) => {
  const { id } = await find(client, 'video/webm')
  const [whole, part, outside] = await client.evaluate(async (i) => {
    const ask = async (range?: string) => {
      const answer = await fetch(window.client.videoURL(i), { headers: range ? { Range: range } : {} })
      return { status: answer.status, of: answer.headers.get('Content-Range'), bytes: [...new Uint8Array(await answer.arrayBuffer())] }
    }
    return Promise.all([ask(), ask('bytes=1000-1999'), ask('bytes=9999999-')])
  }, id)
  expect(whole?.status).toBe(200)
  const size = whole?.bytes.length
  expect(part).toEqual({ status: 206, of: `bytes 1000-1999/${size}`, bytes: whole?.bytes.slice(1000, 2000) })
  expect(outside).toMatchObject({ status: 416, of: `bytes */${size}` })
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 416 (Requested Range Not Satisfiable)')
})

test('a photo and a video are saved under their names, and the page stays', async ({ client }) => {
  for (const type of ['image/heic', 'video/webm']) {
    const { id, name } = await find(client, type)
    const at = client.url()
    const saved = client.waitForEvent('download')
    await client.evaluate((i) => {
      const link = document.createElement('a')
      link.href = window.client.downloadURL(i)
      link.textContent = 'save'
      document.body.append(link)
      link.click()
      link.remove()
    }, id)
    const download = await saved
    expect(download.suggestedFilename()).toBe(name)
    expect(await download.failure()).toBeNull()
    expect(client.url()).toBe(at)
  }
})
