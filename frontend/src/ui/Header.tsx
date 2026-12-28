import type { ReactNode, Ref } from 'react'
import styles from './Header.module.css'

/**
 * Lies over the top of a page, which scrolls under it. It has a Title and
 * then buttons. Its height does not depend on what is in it. A finger or a
 * wheel goes through to the page but on the buttons.
 */
export function Header({ ref, children }: { ref?: Ref<HTMLElement>; children: ReactNode }) {
  return (
    <header ref={ref} className={styles.header}>
      {children}
    </header>
  )
}

/**
 * The title of a page, and a line below it. What is there instead of the title
 * is for the eyes: the page is still called by its title, and nothing is read
 * out when it changes.
 */
export function Title({ title, instead, more }: { title: string; instead?: string; more?: string }) {
  return (
    <div className={styles.title}>
      <h1 className={instead ? styles.unseen : styles.large}>{title}</h1>
      {instead && <p className={styles.large}>{instead}</p>}
      {more && <p className={styles.small}>{more}</p>}
    </div>
  )
}
