import styles from './icons.module.css'

const paths = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  larger: 'M6 12h12M12 6v12',
  options: 'M4 7.5h16M7 12h10M10 16.5h4',
  smaller: 'M6 12h12',
}

export type IconName = keyof typeof paths

/** A picture for a button that has a name of its own. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" className={styles.icon} aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
