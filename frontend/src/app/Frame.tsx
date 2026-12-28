import type { MouseEvent } from 'react'
import { NavLink, Outlet, useMatch } from 'react-router'
import { words } from '@/messages'
import { again } from '@/stores/again'
import styles from './Frame.module.css'

/** What is around every page: the tabs. */
export function Frame() {
  const isLibrary = useMatch('/') !== null
  const press = (event: MouseEvent) => {
    // With one of these keys it is for another tab of the browser
    if (!isLibrary || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    again()
  }
  return (
    <div className={styles.frame}>
      <nav className={styles.tabs}>
        <NavLink to="/" end onClick={press}>
          {words.library}
        </NavLink>
        <NavLink to="/collection">{words.collections}</NavLink>
      </nav>
      <main className={styles.page}>
        <Outlet />
      </main>
    </div>
  )
}
