import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { problems } from './layers'

const src = fileURLToPath(new URL('../src/', import.meta.url))

test('every file of src imports only what its folder may', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]?[jt]sx?$/.test(f))
  expect(files.length).toBeGreaterThan(5)
  expect(files.flatMap((f) => problems(f, readFileSync(src + f, 'utf8')))).toEqual([])
})

test.each([
  ['a layer above', 'ui/Button.tsx', `import { x } from '@/pages/LibraryPage'`],
  ['the folder itself', 'grid/draw.ts', `import { x } from '@/app'`],
  ['a way around @/', 'grid/draw.ts', `import { x } from './../app/App'`],
  ['a type', 'grid/draw.ts', `import type { X } from '@/features/map/PhotoMap'`],
  ['a type, in place', 'grid/draw.ts', `let x: import('@/app/App').X`],
  ['passing on', 'lib/date.ts', `export * from '@/stores/view'`],
  ['when it runs', 'photos/list.ts', `const x = await import('@/grid/draw')`],
  ['a name made when it runs', 'photos/list.ts', 'const x = await import(`@/${y}/draw`)'],
  ['many at once', 'photos/list.ts', `const x = import.meta.glob('../app/*')`],
  ['a worker', 'photos/list.ts', `new Worker(new URL('../app/work.ts', import.meta.url))`],
  ['the same layer', 'photos/list.ts', `import { x } from '@/stores/view'`],
  ['another page', 'pages/LibraryPage.tsx', `import { x } from './MapPage'`],
  ['another feature', 'features/viewer/Viewer.tsx', `import { x } from '../map/PhotoMap'`],
  ['a file outside src', 'lib/date.ts', `import { x } from '@/../e2e/fixture'`],
  ['a path from the root', 'lib/date.ts', `import { x } from '/src/app/App'`],
  ['main', 'app/App.tsx', `import '@/main'`],
  ['React under grid', 'grid/draw.ts', `import { memo } from 'react'`],
  ['a store under grid', 'grid/draw.ts', `import { create } from 'zustand'`],
  ['queries under photos', 'photos/list.ts', `import { QueryClient } from '@tanstack/react-query'`],
  ['a part of a package', 'ui/Button.tsx', `import { x } from 'react-dom/client'`],
  ['Node.js', 'lib/date.ts', `import { x } from 'node:fs'`],
  ['fetch', 'grid/draw.ts', `fetch('x')`],
  ['fetch of the window', 'features/map/PhotoMap.tsx', `window.fetch('x')`],
  ['fetch by its name', 'features/map/PhotoMap.tsx', `globalThis['fetch']('x')`],
  ['fetch taken out', 'features/map/PhotoMap.tsx', `const { fetch: get } = window`],
  ['a store of the browser', 'pages/LibraryPage.tsx', `globalThis.localStorage.setItem('a', 'b')`],
  ['a cookie', 'api/client.ts', `document.cookie = 'a=b'`],
  ['a folder named as what every object has', 'constructor/x.ts', ''],
  ['a new folder', 'hooks/useX.ts', ''],
  ['a file beside main', 'helpers.ts', ''],
  ['a feature without a folder', 'features/map.ts', ''],
])('finds %s', (_, path, code) => {
  expect(problems(path, code)).toHaveLength(1)
})

test.each([
  ['a layer below', 'features/viewer/Viewer.tsx', `import { x } from '@/ui/Button'; import { useState } from 'react'`],
  ['a file of the same page', 'pages/LibraryPage.tsx', `import styles from './LibraryPage.module.css'`],
  ['a file of the same feature', 'features/map/PhotoMap.tsx', `import { x } from './pins'`],
  ['fetch in api', 'api/client.ts', `fetch('x')`],
  ['localStorage in stores', 'stores/view.ts', `localStorage.getItem('a')`],
  ['vitest in a test', 'lib/date.test.ts', `import { test } from 'vitest'`],
])('lets %s be', (_, path, code) => {
  expect(problems(path, code)).toEqual([])
})
