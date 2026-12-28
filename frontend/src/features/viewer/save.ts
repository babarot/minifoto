import { downloadURL } from '@/api/client'
import type { Clock } from '@/grid/queue'
import type { Ask, Why } from './ask'

// Saves the file of a photo or a video. The browser is only sent for one that
// is there: Safari would save the words of a failure instead.

/** How soon a photo may be saved again, in milliseconds. Before that it is the second press of an impatient finger. */
const again = 1000

export type Saving = {
  /** The photos that are not to be saved now, as they are being saved already. */
  busy: readonly string[]
  /** The photo that is looked at, when it could not be. */
  failed: { id: string; why: Why } | undefined
}

export type Saver = {
  state(): Saving
  watch(listener: () => void): () => void
  save(id: string): void
  /** Another photo is looked at, or none. What fails is only said of that one, and not later. */
  look(id: string | undefined): void
}

/** send has the browser save the file at a URL. */
export function createSaver(ask: Ask, send: (url: string) => void, clock: Clock): Saver {
  let now: Saving = { busy: [], failed: undefined }
  let looked: string | undefined
  const listeners = new Set<() => void>()

  function tell(part: Partial<Saving>) {
    now = { ...now, ...part }
    for (const listener of listeners) listener()
  }

  async function save(id: string) {
    if (now.busy.includes(id)) return
    tell({ busy: [...now.busy, id], failed: undefined })
    const rested = new Promise<void>((done) => void clock.after(again, done))
    const url = downloadURL(id)
    const why = await ask(url)
    if (!why) send(url)
    else if (id === looked) tell({ failed: { id, why } })
    await rested
    tell({ busy: now.busy.filter((one) => one !== id) })
  }

  return {
    state: () => now,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    save: (id) => void save(id),
    look(id) {
      looked = id
      if (now.failed && now.failed.id !== id) tell({ failed: undefined })
    },
  }
}

/** Has the browser save a file, which has its name from the server. */
export function sendFor(url: string) {
  const link = document.createElement('a')
  link.href = url
  // Whatever the answer is, the page stays
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}
