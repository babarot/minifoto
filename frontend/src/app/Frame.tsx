import type { MouseEvent } from 'react'
import { Link, NavLink, Outlet, useMatch } from 'react-router'
import { words } from '@/messages'
import { again } from '@/stores/again'
import styles from './Frame.module.css'

/** What is around every page: the tabs. */
export function Frame() {
  const isList = useMatch('/') !== null
  // A photo lies over the list it is from
  const isPhoto = useMatch('/photo/*') !== null
  const isLibrary = isList || isPhoto
  const press = (event: MouseEvent) => {
    // With one of these keys it is for another tab of the browser
    if (!isLibrary || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    again()
  }
  return (
    <div className={styles.frame}>
      <nav className={styles.tabs}>
        <Link to="/" aria-current={isLibrary ? 'page' : undefined} onClick={press}>
          {words.library}
        </Link>
        <NavLink to="/collection">{words.collections}</NavLink>
      </nav>
      <main className={styles.page}>
        <Outlet />
      </main>
    </div>
  )
}
