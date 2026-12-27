import { NavLink, Outlet } from 'react-router'
import { words } from '@/messages'
import styles from './Frame.module.css'

/** What is around every page: the tabs. */
export function Frame() {
  return (
    <div className={styles.frame}>
      <nav className={styles.tabs}>
        <NavLink to="/" end>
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
