import assert from 'node:assert/strict'
import test from 'node:test'
import { boundedView, viewerDownloadName, zoomPercent } from '../src/components/common/viewerZoom'

test('resize preserves the source center and clamps only axes crossing the visible image bounds', () => {
  const image = { width: 400, height: 400 }
  const view = { zoom: 2, x: 80, y: -40 }
  assert.deepEqual(boundedView(view, { width: 600, height: 600 }, image, 1), { zoom: 2, x: 120, y: -60 })
  assert.deepEqual(boundedView(view, { width: 1200, height: 400 }, image, 1), { zoom: 2, x: 0, y: -40 })
  assert.deepEqual(boundedView(view, { width: 780, height: 400 }, image, 1), { zoom: 2, x: 10, y: -40 })
})

test('fit and maximum labels are reserved for actual limits even with sub-percent wheel steps', () => {
  assert.deepEqual([1, 1.002, 1.253, 7.999, 8].map(zoomPercent), [100, 101, 125, 799, 800])
})

test('download filename uses recognized image types, never path parameters or arbitrary extensions', () => {
  assert.equal(viewerDownloadName('data:image/jpeg;base64,AA=='), 'image.jpg')
  assert.equal(viewerDownloadName('/img/asset.AVIF#item'), 'image.avif')
  assert.equal(viewerDownloadName('/img/asset.webp?copy=.png'), 'image.webp')
  assert.equal(viewerDownloadName('/asset?id=hidden.jpg'), 'image')
  assert.equal(viewerDownloadName('blob:local/a'), 'image')
  assert.equal(viewerDownloadName('data:text/plain,foo.png'), 'image')
})
