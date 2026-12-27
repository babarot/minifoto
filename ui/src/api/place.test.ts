import { expect, test } from 'vitest'
import { basePath } from './place'

test('the base path is the directory of the base', () => {
  expect(basePath('http://localhost:8030/token/')).toBe('/token/')
  expect(basePath('http://localhost:5173/')).toBe('/')
})
