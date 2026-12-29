import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { formats, words } from '@/messages'
import { Button, Buttons } from '@/ui/Button'
import styles from './Bar.module.css'
import { keepFocus } from './focus'
import type { Saver } from './save'
import type { Playing, Video } from './video'

// What is at the bottom of a photo.

const failures = { no_picture: words.noFileToSave, no_answer: words.cannotSave }

type Saving = { saver: Saver; id: string | undefined }

/** Why the photo could not be saved. */
export function Failure({ saver, id }: Saving) {
  const { failed } = useSyncExternalStore(saver.watch, saver.state)
  if (!failed || failed.id !== id) return undefined
  return (
    <p role="alert" className={styles.failure}>
      {failures[failed.why]}
    </p>
  )
}

/** What can be done with a photo. Its ID is unknown until its month is there: the buttons stay, as they may have the focus. */
export function Bar({ saver, id, isRunning }: Saving & { isRunning: boolean }) {
  const { busy } = useSyncExternalStore(saver.watch, saver.state)
  return (
    <Buttons>
      <Button name={words.save} icon="save" isOff={id === undefined || busy.includes(id)} onPress={() => id !== undefined && !isRunning && saver.save(id)} />
    </Buttons>
  )
}

/** Before anything is known of it. */
const before: Playing = { isOn: true, isLate: false, trouble: undefined, isMuted: true, at: 0, length: undefined }

const troubles = { no_picture: words.videoNotReady, no_answer: words.cannotLoadVideo, unplayable: words.cannotPlay }

/** Plays and pauses a video, and says where it is. It is drawn anew as the video goes on, so nothing else is in it. */
export function VideoBar({ video, dialog }: { video: Video; dialog: RefObject<HTMLDialogElement | null> }) {
  const { isOn, isLate, trouble, at, length } = useSyncExternalStore(video.watch, video.state) ?? before
  // The slider goes when there is trouble
  useLayoutEffect(() => keepFocus(dialog.current))
  return (
    <div className={styles.player}>
      <Buttons>
        <Button name={isOn ? words.pause : words.play} icon={isOn ? 'pause' : 'play'} onPress={video.toggle} />
        {trouble ? (
          <p role="alert" className={styles.trouble}>
            {troubles[trouble]}
          </p>
        ) : (
          <>
            <Slider video={video} at={at} length={length} />
            <span className={styles.time}>{isLate ? words.loading : length !== undefined && timeOf(at, length)}</span>
          </>
        )}
      </Buttons>
    </div>
  )
}

const timeOf = (at: number, length: number) => words.timeInVideo(formats.position(at * 1000), formats.length(length * 1000))

/**
 * Where the video is. The keys and those who hear the page have the slider of
 * the browser. A finger has all the height of the bar, and need not begin at
 * the knob, as it would have to on an iPhone.
 */
function Slider({ video, at, length }: { video: Video; at: number; length: number | undefined }) {
  const pulled = useRef<{ pointer: number; letGo: () => void }>(null)
  const seekTo = ({ currentTarget, clientX }: PointerEvent) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    video.seek(((clientX - left) / width) * (length ?? 0))
  }
  const letGo = () => {
    pulled.current?.letGo()
    pulled.current = null
  }
  const end = ({ pointerId }: PointerEvent) => {
    if (pulled.current?.pointer === pointerId) letGo()
  }
  return (
    <div
      className={styles.place}
      onPointerDown={(event) => {
        // The first of the fingers: one from before is up, though nobody was told
        if (event.isPrimary) letGo()
        if (event.button !== 0 || pulled.current || length === undefined) return
        // A finger is followed out of the element by itself, a mouse is not
        if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture(event.pointerId)
        pulled.current = { pointer: event.pointerId, letGo: video.hold() }
        seekTo(event)
      }}
      onPointerMove={(event) => {
        if (pulled.current?.pointer !== event.pointerId) return
        // A menu of the system may have taken the end of the press
        if (event.pointerType === 'mouse' && event.buttons === 0) letGo()
        else seekTo(event)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      {/* Off rather than disabled, which would keep the keys from the photo */}
      <input
        type="range"
        className={styles.slider}
        aria-label={words.position}
        aria-valuetext={length === undefined ? undefined : timeOf(at, length)}
        aria-disabled={length === undefined}
        min={0}
        max={length ?? 1}
        step="any"
        value={at}
        onChange={(event) => video.seek(event.target.valueAsNumber)}
        style={{ '--at': length === undefined ? 0 : at / length } as CSSProperties}
      />
    </div>
  )
}
