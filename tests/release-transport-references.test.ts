import { test } from 'node:test'
import assert from 'node:assert/strict'
import { poseImagePath, referenceImageUrl } from '../src/lib/recipeImages'
import type { PoseItem } from '../src/types/gallery'

test('saved editorial line references use the current asset without altering depth or other origins', () => {
  const saved = 'assets/system-poses/img/t8_editorial_P181_front.webp'
  const stock = 'assets/system-poses/img/t8_editorial_P181_front.png'
  const remote = 'https://example.invalid/' + saved
  assert.equal(referenceImageUrl(saved), '/' + stock)
  assert.equal(referenceImageUrl('/' + saved), '/' + stock)
  assert.equal(referenceImageUrl(remote), remote)
  assert.equal(referenceImageUrl('assets/system-poses/img/t8_editorial_P999_front.webp'),
    '/assets/system-poses/img/t8_editorial_P999_front.webp')
  const pose = { 原图: saved, source: 'local' } as PoseItem
  assert.equal(poseImagePath(pose, false), stock)
  assert.equal(poseImagePath(pose, true), 'assets/system-poses/img/depth/t8_editorial_P181_front.webp')
})
