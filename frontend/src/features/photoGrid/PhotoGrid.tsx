import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import type { ViewKey } from '@/api/client'
import { defaultColumns, isNarrow } from '@/grid/columns'
import { createGrid, type Grid } from '@/grid/grid'
import { words } from '@/messages'
import { photos } from '@/photos'
import { onAgain } from '@/stores/again'
import { useLooks } from '@/stores/looks'
import { keepPlace, placeOfList } from '@/stores/places'
import { Header } from '@/ui/Header'
import { useWide } from '@/ui/wide'
import { createCaps } from './caps'
import { ColumnButtons } from './ColumnButtons'
import { Heading } from './Heading'
import { LookMenu } from './LookMenu'
import { findPlace, placeIn } from './place'
import { createShown } from './shown'
import { keepColumns } from './size'
import styles from './PhotoGrid.module.css'

/** How many columns are wanted now: the grid asks again after every choice. */
function columns(width: number): number {
  const { narrow, wide } = useLooks.getState().columns
  return (isNarrow(width) ? narrow : wide) ?? defaultColumns(width)
}

const looks = () => {
  const { shape, dates } = useLooks.getState()
  return { shape, dates }
}

type Props = {
  of: ViewKey
  title: string
  /** Has the grid, for whatever lies over it. */
  gridRef: RefObject<Grid | null>
  /** Is told which photo was pressed. It has to stay the same function. */
  open(index: number): void
}

/**
 * The photos of a view, and the header over them. It is as high as what it is
 * in, and scrolls by itself. React draws the empty element, and the words when
 * there are no photos to see: it is not told of a scroll.
 */
export function PhotoGrid({ of, title, gridRef, open }: Props) {
  const view = photos.view(of)
  const { list, trouble } = useSyncExternalStore(view.watch, view.state)
  const [shown] = useState(createShown)
  const floats = useLooks(({ dates }) => dates === 'float')
  const hasButtons = useWide()
  const place = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const [here, over] = [place.current, header.current]
    if (!here || !over) return undefined
    let [covered, bottom] = [0, 0]
    /** Measures the header and what is free below the photos, which have the edges of a phone in them. */
    const measure = () => {
      const before = [covered, bottom]
      covered = over.offsetHeight
      // A page down of the keys goes on by what is seen
      here.style.scrollPaddingTop = `${covered}px`
      bottom = Number.parseFloat(getComputedStyle(here).scrollPaddingBottom) || 0
      return covered !== before[0] || bottom !== before[1]
    }
    measure()
    const grid = createGrid(here, view, {
      ...looks(),
      columns,
      covered,
      bottom,
      look: shown.look,
      choose: keepColumns,
      open,
      start: (found) => {
        const kept = placeOfList(of)
        return kept && findPlace(found, kept, covered)
      },
    })
    gridRef.current = grid
    const sizes = new ResizeObserver(() => {
      if (measure()) grid.set({ covered, bottom })
    })
    sizes.observe(over)
    const stopLooks = useLooks.subscribe(() => grid.set(looks()))
    const removeCaps = createCaps(here, view, shown)
    const stopAgain = onAgain(() => {
      const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
      here.scrollTo({ top: 0, behavior: isCalm ? 'auto' : 'smooth' })
    })
    return () => {
      // The element is still in the page here, and knows where it is scrolled to
      const l = shown.layout()
      if (l) keepPlace(of, placeIn(l, { scrollTop: here.scrollTop, height: here.clientHeight, covered }))
      stopAgain()
      stopLooks()
      removeCaps()
      sizes.disconnect()
      gridRef.current = null
      grid.close()
      shown.clear()
    }
  }, [of, view, shown, gridRef, open])

  const message = trouble ? words.cannotLoadPhotos : !list ? words.loadingPhotos : list.count === 0 ? words.noPhotos : ''
  const isOver = list !== undefined && list.count > 0
  return (
    <div className={styles.photos}>
      <Header ref={header}>
        <Heading shown={shown} title={title} count={list?.count} floats={floats} />
        {hasButtons && <ColumnButtons shown={shown} />}
        <LookMenu shown={shown} hasSizes={!hasButtons} />
      </Header>
      {/* It can be scrolled with the keys only if it can have the focus */}
      <div ref={place} className={styles.place} role="region" aria-label={list ? words.photoCount(list.count) : words.library} tabIndex={0} />
      <p role="status" className={isOver ? styles.over : styles.alone} data-waits={!list && !trouble}>
        {message}
      </p>
    </div>
  )
}
