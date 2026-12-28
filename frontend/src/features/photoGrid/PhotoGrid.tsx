import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ViewKey } from '@/api/client'
import { defaultColumns } from '@/grid/columns'
import { createGrid, type GridOptions } from '@/grid/grid'
import { words } from '@/messages'
import { photos } from '@/photos'
import styles from './PhotoGrid.module.css'

const options: GridOptions = { columns: defaultColumns, shape: 'square', dates: 'float', covered: 0, bottom: 0 }

/**
 * The photos of a view. It is as high as what it is in, and scrolls by
 * itself. React draws the empty element, and the words when there are no
 * photos to see: it is not told of a scroll.
 */
export function PhotoGrid({ of }: { of: ViewKey }) {
  const view = photos.view(of)
  const { list, trouble } = useSyncExternalStore(view.watch, view.state)
  const place = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!place.current) return undefined
    const grid = createGrid(place.current, view, options)
    return () => grid.close()
  }, [view])

  const message = trouble ? words.cannotLoadPhotos : !list ? words.loadingPhotos : list.count === 0 ? words.noPhotos : ''
  const isOver = list !== undefined && list.count > 0
  return (
    <div className={styles.photos}>
      {/* It can be scrolled with the keys only if it can have the focus */}
      <div ref={place} className={styles.place} role="region" aria-label={list ? words.photoCount(list.count) : words.library} tabIndex={0} />
      <p role="status" className={isOver ? styles.over : styles.alone} data-waits={!list && !trouble}>
        {message}
      </p>
    </div>
  )
}
