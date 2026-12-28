import type { ComponentProps, ReactNode } from 'react'
import { Icon, type IconName } from './icons'
import styles from './Button.module.css'

type Props = Omit<ComponentProps<'button'>, 'className' | 'disabled' | 'children' | 'onClick'> & {
  /** Says what it does: there is only a picture to see. */
  name: string
  icon: IconName
  /** It cannot do anything now. It keeps the focus, which the keys would otherwise lose at the last step. */
  isOff?: boolean
  onPress(): void
}

/** A round button of a header. */
export function Button({ name, icon, isOff = false, onPress, ...others }: Props) {
  return (
    <button
      type="button"
      {...others}
      className={styles.button}
      aria-label={name}
      title={name}
      aria-disabled={isOff}
      onClick={() => {
        if (!isOff) onPress()
      }}
    >
      <Icon name={icon} />
    </button>
  )
}

/** Buttons that belong together, in one pill. */
export function Buttons({ children }: { children: ReactNode }) {
  return <div className={styles.buttons}>{children}</div>
}
