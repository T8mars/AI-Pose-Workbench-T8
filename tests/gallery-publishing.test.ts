import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeGalleryWork, visibleGalleryRecords, type GalleryReceipt } from '../src/lib/galleryPublication'
import type { GenerationHistoryItem } from '../src/types/gallery'
import type { GalleryWork } from '../src/services/zzaiGallery'

const receipt: GalleryReceipt = { id: 7, historyId: 'photo', title: 'Example photo', createdAt: 5, status: 'pending' }
const pending: GalleryWork = { id: 7, title: receipt.title, status: 'pending', slug: 'sample' }
const photo = { id: receipt.historyId, snapshot: { recipe: { portrait: { id: 'reference' } } } } as GenerationHistoryItem

test('a slow pending poll cannot undo a failure or re-open an already finished publication', () => {
  const saved = { photo: receipt }
  for (const status of ['failed', 'published', 'draft'] as const) {
    const complete = mergeGalleryWork(saved, receipt, { ...pending, status })
    assert.equal(complete.photo.status, status)
    assert.equal(mergeGalleryWork(complete, receipt, pending), complete)
    assert.equal(mergeGalleryWork(complete, receipt, { ...pending, status: 'failed' }), complete)
  }
})

test('work identity and start time protect newer retries from stale gallery responses', () => {
  const saved = { photo: receipt }
  assert.equal(mergeGalleryWork(saved, receipt, { ...pending, id: 9 }), saved)
  assert.equal(mergeGalleryWork(saved, { ...receipt, id: 1 }, pending), saved)
  const attempt: GalleryReceipt = { ...receipt, createdAt: 6, status: 'unknown', id: undefined }
  const current = { photo: attempt }
  assert.equal(mergeGalleryWork(current, receipt, pending), current)
  assert.equal(mergeGalleryWork(current, attempt, pending).photo.status, 'pending')
})

test('publication history stays hidden until hydration; job, photo and inherited privacy hide records without deletion', () => {
  const saved = { photo: receipt }
  assert.deepEqual(visibleGalleryRecords(saved, [photo], {}, true, false), [])
  for (const mark of ['result:photo', 'job:photo', 'asset:reference']) {
    assert.deepEqual(visibleGalleryRecords(saved, [photo], { [mark]: true }, false, true), [])
  }
  assert.deepEqual(visibleGalleryRecords(saved, [], { 'result:photo': true }, true, true), [])
  assert.deepEqual(visibleGalleryRecords(saved, [], { 'job:photo': true }, false, true), [])
  assert.deepEqual(visibleGalleryRecords(saved, [{ ...photo, privateLocal: true }], {}, false, true), [])
  assert.deepEqual(visibleGalleryRecords(saved, [photo], {}, true, true), [receipt])
  assert.deepEqual(visibleGalleryRecords(saved, [], {}, true, true), [receipt])
})

test('safe mode hides restricted history outputs and their public links', () => {
  const saved = { photo: receipt }
  const restricted = { ...photo, importedWork: { restricted: true } } as GenerationHistoryItem
  assert.deepEqual(visibleGalleryRecords(saved, [restricted], {}, true, true), [])
  assert.deepEqual(visibleGalleryRecords(saved, [restricted], {}, false, true), [receipt])
})
