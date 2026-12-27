/**
 * The build of the UI this page is, which the server puts into it. There is
 * none when Vite serves the page in development.
 */
export function pageBuild(): string | undefined {
  return document.querySelector<HTMLMetaElement>('meta[name="minifoto-build"]')?.content || undefined
}

/**
 * The build of the UI in the server now, or nothing when it cannot be told.
 * It is asked for each time: an answer from the browser's cache would name
 * the build of the day it was stored.
 */
export async function serverBuild(): Promise<string | undefined> {
  try {
    const answer = await fetch('api/status', { cache: 'no-store' })
    return answer.headers.get('X-Minifoto-Build') || undefined
  } catch {
    return undefined
  }
}
