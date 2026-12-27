import { expect, test } from './fixture'

test('the icons and the manifest are found from every page', async ({ page, request, server }) => {
  await page.goto('collection')
  const links = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')
    .evaluateAll((all) => all.map((l) => (l as HTMLLinkElement).href))
  expect(links).toHaveLength(3)
  const manifest = links.find((l) => l.includes('manifest')) ?? ''
  const m = (await (await request.get(manifest)).json()) as { start_url: string; scope: string; icons: { src: string }[] }
  // Added to the home screen, it opens where the token is
  expect(new URL(m.start_url, manifest).href).toBe(server)
  expect(new URL(m.scope, manifest).href).toBe(server)
  const images = [...links.filter((l) => l !== manifest), ...m.icons.map((i) => new URL(i.src, manifest).href)]
  for (const url of images) {
    const answer = await request.get(url)
    expect(answer.status(), url).toBe(200)
    expect(answer.headers()['content-type'], url).toMatch(/^image\//)
  }
})
