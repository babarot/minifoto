import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type Ref, type RefObject } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { reach, type ViewKey } from '@/api/client'
import type { Grid } from '@/grid/grid'
import { formats, words } from '@/messages'
import { photos } from '@/photos'
import { Button } from '@/ui/Button'
import { createAsk } from './ask'
import { Bar, Failure, VideoBar } from './Bar'
import { clock } from './clock'
import { keepFocus } from './focus'
import type { Photo } from './photo'
import { createSaver, sendFor } from './save'
import { createShowing, nothing } from './showing'
import { createTrack, type Track } from './track'
import { addressNow, createUrls } from './url'
import { createVideo, type Video } from './video'
import styles from './Viewer.module.css'

/** Opens a photo by its index in the list. */
export type Opener = { open(index: number): void }

type Props = {
  of: ViewKey
  /** The path of the list. That of a photo comes after it. */
  list: string
  /** The list itself, which has to be in the page before. */
  below: RefObject<Grid | null>
  ref: Ref<Opener>
}

const messages = { loading: words.loadingPhotos, trouble: words.cannotLoadPhotos, missing: words.noSuchPhoto }

/** What it is called, and where it was taken. */
const nameOf = ({ name, city }: Photo) => (city ? words.together([name, city]) : name)

/**
 * One photo as large as the screen, over the list it is from. Which one is in
 * the URL. The photos themselves are moved without React, which draws the
 * buttons and the words.
 */
export function Viewer({ of, list, below, ref }: Props) {
  const navigate = useNavigate()
  const location = useLocation()
  const [urls] = useState(() => createUrls(navigate, list))
  const [showing] = useState(createShowing)
  const [ask] = useState(() => createAsk(reach, clock))
  const [video] = useState(() => createVideo(ask, clock))
  const [saver] = useState(() => createSaver(ask, sendFor, clock))
  const { photo, message, hasBefore, hasAfter, hasMoved, isRunning } = useSyncExternalStore(showing.watch, showing.state)
  const dialog = useRef<HTMLDialogElement>(null)
  const ground = useRef<HTMLDivElement>(null)
  const row = useRef<HTMLDivElement>(null)
  const chrome = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const track = useRef<Track>(null)

  useLayoutEffect(() => {
    if (!dialog.current || !ground.current || !row.current || !chrome.current || !strip.current || !below.current) return undefined
    const parts = { dialog: dialog.current, ground: ground.current, row: row.current, chrome: chrome.current, strip: strip.current }
    const made = createTrack(parts, photos.view(of), below.current, urls, clock, (next) => {
      showing.set(next)
      // The next one that is opened may be opened somewhere else
      if (next === nothing) video.forget()
    })
    track.current = made
    const stopVideo = video.follow(made)
    // Safari may have shown the way back itself, from the edge of a phone
    const onPop = (event: PopStateEvent) => made.arrive(addressNow(), event.hasUAVisualTransition)
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      track.current = null
      made.stop()
      stopVideo()
    }
  }, [of, below, urls, showing, video])

  // After the one above, which has it made. It is for the first URL and those the page goes to by itself
  useLayoutEffect(() => {
    urls.note(location.state)
    track.current?.arrive(addressNow(), false)
  }, [location, urls])

  useLayoutEffect(() => keepFocus(dialog.current))

  // What could not be saved is said of the photo that is looked at
  const id = photo?.id
  useEffect(() => saver.look(id), [saver, id])

  // A failure is not to be missed while the photo is by itself. Whoever wants it so again presses again
  useEffect(() => {
    const onEach = (watch: Video['watch'], failure: () => unknown) => {
      let last = failure()
      return watch(() => {
        const now = failure()
        if (now && now !== last) track.current?.bare(false)
        last = now
      })
    }
    const stops = [onEach(saver.watch, () => saver.state().failed), onEach(video.watch, () => video.state()?.trouble)]
    return () => {
      for (const stop of stops) stop()
    }
  }, [saver, video])

  useImperativeHandle(ref, () => ({ open: (index) => track.current?.open(index) }), [])

  const close = () => track.current?.close()
  const onKey = (event: KeyboardEvent) => {
    // What is hidden cannot have the focus
    if (event.key === 'Tab') track.current?.bare(false)
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape') close()
    else if (event.key === 'ArrowLeft') track.current?.step(-1)
    else if (event.key === 'ArrowRight') track.current?.step(1)
    // On a button it presses that
    else if (event.key === ' ' && photo?.isVideo && !(event.target instanceof HTMLButtonElement)) {
      if (!event.repeat) video.toggle()
    } else return
    // Escape would close the dialog without its way back into the list
    event.preventDefault()
  }

  return (
    <dialog
      ref={dialog}
      className={styles.viewer}
      aria-label={photo ? nameOf(photo) : words.photo}
      tabIndex={-1}
      onKeyDown={onKey}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClose={() => track.current?.closed()}
    >
      <div ref={ground} className={styles.ground} />
      <div ref={row} className={styles.row} />
      <div ref={chrome} className={styles.chrome}>
        <div className={styles.head}>
          <Button name={words.close} icon="back" onPress={close} />
          {photo && <When photo={photo} />}
          {photo?.isVideo && !isRunning && <Sound video={video} />}
        </div>
        {/* They stay when the month of a photo is not there yet: they may have the focus */}
        {(photo || hasBefore || hasAfter) && (
          <>
            <div className={styles.previous}>
              <Button name={words.previous} icon="back" isOff={!hasBefore} onPress={() => track.current?.step(-1)} />
            </div>
            <div className={styles.next}>
              <Button name={words.next} icon="next" isOff={!hasAfter} onPress={() => track.current?.step(1)} />
            </div>
          </>
        )}
        <div className={styles.foot}>
          {/* What comes and goes is above the strip, which stays under the finger */}
          {photo?.isVideo && !isRunning && <VideoBar video={video} dialog={dialog} />}
          <Failure saver={saver} id={id} />
          {/* The keys and the buttons beside the photo do all that it does. strip.ts says when it is there */}
          <div ref={strip} className={styles.strip} aria-hidden="true" hidden />
          {(photo || hasBefore || hasAfter) && <Bar saver={saver} id={id} isRunning={isRunning} />}
        </div>
      </div>
      <p role="status" className={message ? styles.message : styles.unseen} data-waits={message === 'loading'}>
        {/* The focus stays where it is, so nobody would hear that it is another photo */}
        {message ? messages[message] : photo && hasMoved && !isRunning ? nameOf(photo) : ''}
      </p>
    </dialog>
  )
}

/** Whether the videos are heard. */
function Sound({ video }: { video: Video }) {
  const isMuted = useSyncExternalStore(video.watch, () => video.state()?.isMuted ?? true)
  return (
    <div className={styles.sound}>
      <Button name={words.sound} icon={isMuted ? 'silent' : 'sound'} aria-pressed={!isMuted} onPress={video.sound} />
    </div>
  )
}

/** When and where a photo was taken. */
function When({ photo: { taken, city } }: { photo: Photo }) {
  const { date, weekday, time } = formats.parts(taken)
  return (
    <p className={styles.when}>
      {words.dateAndWeekday(date, weekday)}
      <span>{words.timeAndPlace(time, city)}</span>
    </p>
  )
}
