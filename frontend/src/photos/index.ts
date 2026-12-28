import { month, skeleton } from '@/api/client'
import { createPhotos } from './photos'

export type { Bone, List, ListChange } from './list'
export { monthAt } from './list'
export type { MonthPhotos } from './month'
export type { PhotoView, ViewState } from './view'

/** The photos of the server this page is from. */
export const photos = createPhotos({
  read: { skeleton, month },
  clock: {
    now: () => performance.now(),
    after(ms, run) {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  },
  page: {
    shown: () => document.visibilityState === 'visible',
    onChange(listener) {
      document.addEventListener('visibilitychange', listener)
      return () => document.removeEventListener('visibilitychange', listener)
    },
  },
})
