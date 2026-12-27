import { once } from 'node:events'
import { createServer } from 'node:net'
import { expect, test } from 'vitest'
import { inUse, namesOf, portsOf } from './registry.ts'

test.each([
  ['/made/up/quiet-harbor-12ab', 'quiet-harbor-12ab'],
  ['/made/up/My_Photos (2)', 'my-photos-2'],
  ['/made/up/--a--', 'a'],
  ['/made/up/Ünder', 'nder'],
  ['/made/up/...', 'minifoto'],
  [`/made/up/${'x'.repeat(39)}-yz`, 'x'.repeat(39)],
])('%s is named %s', (folder, name) => {
  const [first, second] = namesOf(folder)
  expect(first).toBe(name)
  expect(second).toMatch(new RegExp(`^${name}-[0-9a-f]{4}$`))
})

test('folders of the same name have different second names', () => {
  expect(namesOf('/one/photos')[1]).not.toBe(namesOf('/two/photos')[1])
})

test('a name always tries the same ports, each once', () => {
  const ports = portsOf('photos')
  expect(ports).toEqual(portsOf('photos'))
  expect(new Set(ports).size).toBe(1000)
  expect(Math.min(...ports)).toBe(24000)
  expect(Math.max(...ports)).toBe(24999)
  expect(portsOf('albums')[0]).not.toBe(ports[0])
})

test.each(['127.0.0.1', '::1', '0.0.0.0'])('sees a port in use on %s', async (host) => {
  const server = createServer().listen(0, host)
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  expect(await inUse(port)).toBe(true)
  server.close()
  await once(server, 'close')
  expect(await inUse(port)).toBe(false)
})
