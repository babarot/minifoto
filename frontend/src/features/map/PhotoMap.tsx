import { Map as MapLibre, setWorkerUrl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useEffect, useRef } from 'react'
import { words } from '@/messages'
import styles from './PhotoMap.module.css'

// MapLibre looks for its worker beside its own file, where the build does not
// leave it
setWorkerUrl(new URL(workerUrl, import.meta.url).href)

const STYLE = 'https://tiles.openfreemap.org/styles/positron'

export function PhotoMap() {
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!place.current) return
    const map = new MapLibre({ container: place.current, style: STYLE, center: [138, 37], zoom: 4 })
    return () => map.remove()
  }, [])
  return <div ref={place} className={styles.map} role="region" aria-label={words.map} />
}
