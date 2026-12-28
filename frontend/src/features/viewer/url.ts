import type { NavigateFunction } from 'react-router'

// The URL of a photo, and the way back from it. Opened from the list, a photo
// is one entry of the history whichever one it becomes, so that one step back
// is the list again. Opened by its URL, there may be no list before it.

/** Which photo a URL is of. */
export type Address = { month: string; id: string }

export const isSame = (a: Address, b: Address) => a.month === b.month && a.id === b.id

/**
 * Which photo the URL of the page is of now. What the router says of it comes
 * later, and not at all when someone went there and back before it was drawn.
 */
export function addressNow(): Address | undefined {
  const [, month, id] = /\/photo\/([^/]+)\/([^/]+)\/?$/.exec(location.pathname) ?? []
  return month && id ? { month: decoded(month), id: decoded(id) } : undefined
}

/** A URL that someone has cut or changed may not be one. It is of no photo then, which is said. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export type Urls = {
  /** A photo is opened from the list. */
  push(to: Address): void
  /** It is another one by now. */
  replace(to: Address): void
  /** Back to the list. When the URL is that of the list is told later. */
  leave(): void
  /** The URL of the list instead of this one, whatever is before it. */
  home(): void
}

/** What an entry of the history says of a photo that was opened from the list. The browser keeps it when the page is loaded again. */
const fromList = { fromList: true }
const isFromList = (state: unknown) => typeof state === 'object' && state !== null && 'fromList' in state

/** list is the path of the list. note takes what the entry of now holds, whenever that is another one. */
export function createUrls(navigate: NavigateFunction, list: string): Urls & { note(state: unknown): void } {
  let isOurs = false
  const pathOf = ({ month, id }: Address) => `${list}photo/${encodeURIComponent(month)}/${encodeURIComponent(id)}`
  const go = (to: string, replace: boolean) => void navigate(to, { replace, state: isOurs ? fromList : null })
  const home = () => {
    isOurs = false
    go(list, true)
  }
  return {
    push(to) {
      isOurs = true
      go(pathOf(to), false)
    },
    replace: (to) => go(pathOf(to), true),
    leave() {
      if (isOurs) void navigate(-1)
      else home()
    },
    home,
    note(state) {
      isOurs = isFromList(state)
    },
  }
}
