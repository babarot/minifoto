import { useCallback, useRef } from 'react'
import { PhotoGrid } from '@/features/photoGrid/PhotoGrid'
import { Viewer, type Opener } from '@/features/viewer/Viewer'
import type { Grid } from '@/grid/grid'
import { words } from '@/messages'

/** The list of all photos, and one of them over it. */
export function LibraryPage() {
  const grid = useRef<Grid>(null)
  const viewer = useRef<Opener>(null)
  const open = useCallback((index: number) => viewer.current?.open(index), [])
  return (
    <>
      <PhotoGrid of="library" title={words.library} gridRef={grid} open={open} />
      {/* After the grid, which has to be there first */}
      <Viewer of="library" list="/" below={grid} ref={viewer} />
    </>
  )
}
