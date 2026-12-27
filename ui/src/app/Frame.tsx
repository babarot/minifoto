import { NavLink, Outlet } from 'react-router'
import styles from './Frame.module.css'

/** What is around every page: the tabs. */
export function Frame() {
  return (
    <div className={styles.frame}>
      <nav className={styles.tabs}>
        <NavLink to="/" end>
          ライブラリ
        </NavLink>
        <NavLink to="/collection">コレクション</NavLink>
      </nav>
      <main className={styles.page}>
        <Outlet />
      </main>
    </div>
  )
}
