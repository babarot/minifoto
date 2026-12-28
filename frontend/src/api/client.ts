import { pageBuild } from './build'
import type { Failure, FailureCode, Month, PhotoInfo, Skeleton } from './gen/server'

// The one place that knows the URLs of the API and what each answers with.
// They are relative: the base of the page is where the token is.

/** Names a view of the photos, as the server reads it. */
export type ViewKey = 'library' | 'loved' | 'video' | 'recent' | `place:${string}` | `area:${string}`

/** What a request ends with when it gets no answer to use. It holds no words for the screen. */
export class Failed extends Error {
  /** Why, as the server says, or no_answer when it did not say anything. */
  readonly code: FailureCode | 'no_answer'

  constructor(code: FailureCode | 'no_answer') {
    super(code)
    this.name = 'Failed'
    this.code = code
  }
}

/**
 * What a view has, or nothing as long as the server never read the list:
 * that is not the same as a view without photos.
 */
export async function skeleton(key: ViewKey, signal?: AbortSignal): Promise<Skeleton | undefined> {
  const found = await get<Skeleton>(`api/view/${encodeURIComponent(key)}`, signal)
  return found.ready ? found : undefined
}

/**
 * The photos of a month, in the version the skeleton names. The browser keeps
 * them. When the month has changed since, it fails with old_version, and the
 * skeleton has to be read again.
 */
export function month(key: ViewKey, name: string, version: string, signal?: AbortSignal): Promise<Month> {
  const query = new URLSearchParams({ v: version })
  return get<Month>(`api/view/${encodeURIComponent(key)}/${encodeURIComponent(name)}?${query}`, signal)
}

/**
 * Where a picture of a photo is. The browser keeps it for a year, by a v that
 * changes whenever the picture does: pictures from the skeleton, and the
 * thumbhash. Without a thumbhash the picture is still to be made, and there is
 * no v.
 */
export function pictureURL(size: 'thumb' | 'preview', id: string, pictures: string, thumbhash: string): string {
  const url = `api/photo/${encodeURIComponent(id)}/${size}`
  return thumbhash ? `${url}?${new URLSearchParams({ v: `${pictures}-${thumbhash}` })}` : url
}

/**
 * Reads the picture at a URL from pictureURL, and tells when its answer has
 * begun: before that, the server is waiting for Immich.
 *
 * It is not left to the src of an <img>, because Safari goes on with that
 * request whatever becomes of the image. Six pictures that do not come would
 * take all its connections to the server for as long as they like.
 */
export async function picture(url: string, begun: () => void, signal?: AbortSignal): Promise<Blob> {
  try {
    const answer = await fetch(url, { signal: signal ?? null })
    if (answer.ok) {
      begun()
      return await answer.blob()
    }
    throw new Failed(((await answer.json()) as Partial<Failure> | null)?.code ?? 'no_answer')
  } catch (error) {
    signal?.throwIfAborted()
    throw error instanceof Failed ? error : new Failed('no_answer')
  }
}

/**
 * Where the file of a photo is, to look at it closely. The browser does not
 * keep it. What it cannot show, such as a HEIC in most of them, fails to
 * decode, and what is of no use to any browser is not there at all: the
 * preview has to do for both.
 */
export function originalURL(id: string): string {
  return fileURL(id, 'original')
}

/** Where a video is, for the src of a <video>. It comes in parts, and the browser does not keep it. */
export function videoURL(id: string): string {
  return fileURL(id, 'video')
}

/** Where the file of a photo or a video is to be saved from, under its own name: a link there does not leave the page. */
export function downloadURL(id: string): string {
  return fileURL(id, 'download')
}

/**
 * Fails when the file at a URL from videoURL or downloadURL cannot be had now.
 * Nothing of the file is read. A <video> does not say why it fails, and Safari
 * saves the answer to a failed download as if it were the file.
 */
export async function reach(url: string, signal?: AbortSignal): Promise<void> {
  let answer: Response
  try {
    answer = await fetch(url, { method: 'HEAD', signal: signal ?? null })
  } catch {
    signal?.throwIfAborted()
    throw new Failed('no_answer')
  }
  // Without a body, the status is all it says
  if (!answer.ok) throw new Failed(answer.status === 404 ? 'no_picture' : 'immich_failed')
}

const fileURL = (id: string, way: 'original' | 'video' | 'download') => `api/photo/${encodeURIComponent(id)}/${way}`

/** What the lists do not tell about a photo or a video: the type, the size and the name of its file. */
export function photoInfo(id: string, signal?: AbortSignal): Promise<PhotoInfo> {
  return get<PhotoInfo>(`api/photo/${encodeURIComponent(id)}/info`, signal)
}

/**
 * The build of the UI in the server now, or nothing when it cannot be told.
 * It is asked for each time: an answer from the browser's cache would name
 * the build of the day it was stored.
 */
export async function serverBuild(): Promise<string | undefined> {
  try {
    return buildOf(await fetch('api/status', { cache: 'no-store' }))
  } catch {
    return undefined
  }
}

let tell: (build: string) => void = () => {}

/** Has listener told, with every answer that shows it, that the server has another UI than this page. */
export function onAnotherBuild(listener: (build: string) => void) {
  tell = listener
}

const buildOf = (answer: Response) => answer.headers.get('X-Minifoto-Build') || undefined

/** What serverBuild said when an answer named a build other than the one of the page, by that build. */
const asked = new Map<string, Promise<string | undefined>>()

/**
 * Looks at the build an answer names. It may be an old answer that the
 * browser kept, so the server is asked: once for each build, because all the
 * months can come out of the cache at once.
 */
async function listen(answer: Response) {
  const page = pageBuild()
  const named = buildOf(answer)
  if (!page || !named || named === page) return
  const asking = asked.get(named) ?? serverBuild()
  asked.set(named, asking)
  const server = await asking
  if (!server) asked.delete(named)
  else if (server !== page) tell(server)
}

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  let answer: Response
  let body: unknown
  try {
    answer = await fetch(url, { signal: signal ?? null })
    void listen(answer)
    body = await answer.json()
  } catch {
    // Whoever gave up knows why, and nothing failed
    signal?.throwIfAborted()
    throw new Failed('no_answer')
  }
  if (!answer.ok) throw new Failed((body as Partial<Failure> | null)?.code ?? 'no_answer')
  return body as T
}
