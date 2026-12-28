import { expect, test } from 'vitest'
import { downloadURL, originalURL, pictureURL, videoURL } from './client'

test('the URL of a picture has the version and the thumbhash in it', () => {
  expect(pictureURL('thumb', 'made-up', '7', '+/eHBQAAd3d3d3d3dw==')).toBe(
    'api/photo/made-up/thumb?v=7-%2B%2FeHBQAAd3d3d3d3dw%3D%3D',
  )
  expect(pictureURL('preview', 'made-up', '0', 'AQID')).toBe('api/photo/made-up/preview?v=0-AQID')
})

test('a picture without a thumbhash is not to be kept, so its URL has no v', () => {
  expect(pictureURL('thumb', 'made-up', '7', '')).toBe('api/photo/made-up/thumb')
})

test('files have no v, because no browser keeps them', () => {
  expect(originalURL('made-up')).toBe('api/photo/made-up/original')
  expect(videoURL('made-up')).toBe('api/photo/made-up/video')
  expect(downloadURL('a/b')).toBe('api/photo/a%2Fb/download')
})
