import type { Page } from '@playwright/test'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'

/** A module, and the styles of the elements it makes. */
export type Script = { code: string; css: string }

/**
 * Builds one module of src with all it needs, to test it without a page that
 * uses it. It is the same code, in a real browser and with a real server.
 */
export async function scriptOf(module: string): Promise<Script> {
  const src = fileURLToPath(new URL('../src', import.meta.url))
  const made = await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@': src } },
    build: { write: false, lib: { entry: `${src}/${module}`, formats: ['es'] } },
  })
  const [first] = Array.isArray(made) ? made : []
  const output = first?.output ?? []
  const [file] = output.flatMap((f) => (f.type === 'chunk' ? [f] : []))
  if (!file) throw new Error(`${module} was not built`)
  const css = output.flatMap((f) => (f.type === 'asset' && f.fileName.endsWith('.css') ? [String(f.source)] : []))
  return { code: file.code, css: css.join('\n') }
}

/** Opens a page that asks the API for nothing by itself. */
export const openQuiet = (page: Page) => page.goto('collection')

/** Puts what a script exports into the page, as window[name]. */
export async function putInto(page: Page, server: string, name: string, script: Script) {
  await page.route(`${server}assets/${name}.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: script.code }))
  if (script.css) await page.addStyleTag({ content: script.css })
  await page.evaluate(
    async ([as, url]) => {
      Object.assign(window, { [as]: await import(url) })
    },
    [name, `${server}assets/${name}.js`] as const,
  )
}
