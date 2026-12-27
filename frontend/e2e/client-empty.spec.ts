import { skeletonOf, test } from './client'
import { expect } from './fixture'

test.use({ photos: 'empty' })

test('the skeleton is there and has no months', async ({ client }) => {
  expect((await skeletonOf(client, 'library')).months).toEqual([])
})
