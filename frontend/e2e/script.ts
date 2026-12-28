import type { Page } from '@playwright/test'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'

/**
 * Builds one module of src with all it needs, to test it without a page that
 * uses it. It is the same code, in a real browser and with a real server.
 */
export async function scriptOf(module: string): Promise<string> {
  const src = fileURLToPath(new URL('../src', import.meta.url))
  const made = await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@': src } },
    build: { write: false, lib: { entry: `${src}/${module}`, formats: ['es'] } },
  })
  const [first] = Array.isArray(made) ? made : []
  const [file] = first?.output ?? []
  if (!file) throw new Error(`${module} was not built`)
  return file.code
}

/** Opens a page with what a script exports in it, as window[name]. */
export async function openWith(page: Page, server: string, name: string, script: string) {
  await page.route(`${server}assets/${name}.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: script }))
  await page.goto('./')
  await page.evaluate(
    async ([as, url]) => {
      Object.assign(window, { [as]: await import(url) })
    },
    [name, `${server}assets/${name}.js`] as const,
  )
}
