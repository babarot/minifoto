import styles from './icons.module.css'

const paths = {
  back: 'M15 5l-7 7 7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  larger: 'M6 12h12M12 6v12',
  next: 'M9 5l7 7-7 7',
  options: 'M4 7.5h16M7 12h10M10 16.5h4',
  pause: 'M9 6v12M15 6v12',
  play: 'M8 5.5v13L18.5 12z',
  save: 'M12 4v11M8 11l4 4 4-4M5 19.5h14',
  silent: 'M4 9.5v5h3.5l4.5 4v-13l-4.5 4zM16 9.5l5 5M21 9.5l-5 5',
  smaller: 'M6 12h12',
  sound: 'M4 9.5v5h3.5l4.5 4v-13l-4.5 4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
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
