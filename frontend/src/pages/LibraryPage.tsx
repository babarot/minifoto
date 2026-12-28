import { PhotoGrid } from '@/features/photoGrid/PhotoGrid'
import { words } from '@/messages'

export function LibraryPage() {
  return <PhotoGrid of="library" title={words.library} />
}
