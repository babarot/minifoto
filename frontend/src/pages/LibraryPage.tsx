import { PhotoGrid } from '@/features/photoGrid/PhotoGrid'
import { words } from '@/messages'
import styles from './LibraryPage.module.css'

export function LibraryPage() {
  return (
    <div className={styles.page}>
      <h1>{words.library}</h1>
      <PhotoGrid of="library" />
    </div>
  )
}
