import { posix } from 'node:path'
import { parseSync } from 'vite'
import { isNode, walk, type Node } from './walk'

type Folder = {
  /** Where it is, from the bottom up. Files import only from lower layers. */
  layer: number
  /** The packages it may import. */
  packages: string[]
  /** Its parts do not know each other: a page, or a folder of a feature. */
  parts?: true
}

/**
 * The folders of src. A folder that is not here fails the check, so a new one
 * is placed on purpose, and so is a package.
 */
const folders: Record<string, Folder> = {
  app: { layer: 7, packages: ['react', 'react-router', '@tanstack/react-query'] },
  pages: { layer: 6, packages: ['react', 'react-router', '@tanstack/react-query'], parts: true },
  features: { layer: 5, packages: ['react', 'react-router', '@tanstack/react-query', 'maplibre-gl'], parts: true },
  ui: { layer: 4, packages: ['react'] },
  // Without React from here down, but for what stores needs: it must not run
  // on every scroll
  grid: { layer: 3, packages: [] },
  photos: { layer: 2, packages: [] },
  stores: { layer: 2, packages: ['zustand'] },
  api: { layer: 1, packages: [] },
  messages: { layer: 1, packages: [] },
  lib: { layer: 1, packages: ['thumbhash'] },
}

/** The one file outside the folders, which starts the UI. */
const start = { file: 'main.tsx', packages: ['react', 'react-dom'] }

/** What reaches out of the page, and the one folder that may name it, however it gets at it. */
const names: Record<string, string> = {
  fetch: 'api',
  XMLHttpRequest: 'api',
  WebSocket: 'api',
  EventSource: 'api',
  sendBeacon: 'api',
  localStorage: 'stores',
  sessionStorage: 'stores',
  indexedDB: 'stores',
  cookie: 'stores',
}

const imports = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression',
  'TSImportType',
  'TSExternalModuleReference',
])

/** The part of a folder a file is in: pages/LibraryPage.module.css is in LibraryPage. */
const partOf = (path: string) => path.split('/')[1]?.split('.')[0]

/**
 * What is wrong with a file of src, by the files it really reads: how an
 * import is written makes no difference. The path is from src.
 */
export function problems(path: string, code: string): string[] {
  const found: string[] = []
  const [name = ''] = path.split('/')
  const here = path === start.file ? undefined : path.includes('/') && Object.hasOwn(folders, name) ? folders[name] : undefined
  if (path !== start.file && !here) return [`${path}: ${name} is not in the table of folders`]
  if (here?.parts && name === 'features' && path.split('/').length < 3) {
    return [`${path}: a feature is a folder in features`]
  }
  const packages = here?.packages ?? start.packages

  const check = (from: string) => {
    const [file = ''] = from.split('?')
    const say = (why: string) => found.push(`${path}: imports ${from}, ${why}`)
    if (!/^(\.|@\/)/.test(file)) {
      const pkg = file.split('/', file.startsWith('@') ? 2 : 1).join('/')
      const isTest = /\.test\.tsx?$/.test(path) && pkg === 'vitest'
      if (!packages.includes(pkg) && !isTest) say('a package it may not use')
      return
    }
    const target = posix.normalize(file.startsWith('@/') ? file.slice(2) : posix.join(posix.dirname(path), file))
    const [folder = ''] = target.split('/')
    const there = Object.hasOwn(folders, folder) ? folders[folder] : undefined
    if (!there) return say('which is in no folder of the table')
    if (!here) return
    if (folder === name) {
      if (here.parts && partOf(target) !== partOf(path)) say(`another part of ${name}`)
      return
    }
    if (there.layer >= here.layer) say(`and ${folder} is not below ${name}`)
  }

  const parsed = parseSync(path, code)
  if (parsed.errors.length > 0) return [`${path}: cannot be read: ${parsed.errors[0]?.message}`]
  walk(parsed.program as unknown as Node, (n) => {
    if (imports.has(n.type)) {
      const source = n['source'] ?? n['argument'] ?? n['expression']
      if (isNode(source)) {
        const literal = source.type === 'TSLiteralType' ? source['literal'] : source
        const value = isNode(literal) ? literal['value'] : undefined
        if (typeof value === 'string') check(value)
        else found.push(`${path}: imports something that is known only when it runs`)
      }
    }
    // A worker is named as new URL('./x.ts', import.meta.url)
    if (n.type === 'NewExpression' && isNode(n['callee']) && n['callee']['name'] === 'URL') {
      const [file, base] = n['arguments'] as Node[]
      const of = base?.type === 'MemberExpression' && isNode(base['object']) && base['object'].type === 'MetaProperty'
      if (of && file?.type === 'Literal') check(String(file['value']))
    }
    // import.meta.glob takes in files without naming them
    if (n.type === 'MemberExpression' && isNode(n['object']) && n['object'].type === 'MetaProperty') {
      const property = n['property']
      if (isNode(property) && !['url', 'env'].includes(String(property['name']))) {
        found.push(`${path}: uses import.meta.${String(property['name'])}`)
      }
    }
    const word = n.type === 'Identifier' ? n['name'] : n.type === 'Literal' ? n['value'] : undefined
    if (typeof word === 'string' && Object.hasOwn(names, word) && names[word] !== name) {
      found.push(`${path}: names ${word}, which only ${names[word]} may`)
    }
  })
  return found
}
