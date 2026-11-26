import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newestCatalogEntries } from '../src/lib/galleryRecency'

test('newest first, equal dates and older undated entries keep their catalog order', () => {
  const entries = [
    { item: { id: 'undated-first' } }, { item: { id: 'older', catalogAddedOn: '2026-10-26' } },
    { item: { id: 'recent-front', catalogAddedOn: '2026-11-26' } },
    { item: { id: 'undated-second' } }, { item: { id: 'recent-side', catalogAddedOn: '2026-11-26' } },
  ]
  const ids = (items: typeof entries) => items.map(({ item }) => item.id)
  assert.deepEqual(ids(newestCatalogEntries(entries)), ['recent-front', 'recent-side', 'older', 'undated-first', 'undated-second'])
  assert.equal(ids(entries)[0], 'undated-first')
})
