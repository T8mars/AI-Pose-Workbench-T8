import assert from 'node:assert/strict'
import test from 'node:test'
import { HistoryEntryChanged, removeHistoryRecord, retainHistoryRecord } from '../src/lib/historyRetention'
import { historyFilter, historyRowKey } from '../src/lib/historyFilters'
import type { GenerationHistoryItem } from '../src/types/gallery'

function sample(id: string, retained = true): GenerationHistoryItem {
  return {
    id, recipeSummary: id, prompt: '暮色\n长焦', createdAt: 1, model: 'Ｆilm-v1', provider: 'seedance',
    imageUrl: 'unused', retained,
  }
}

test('history search matches all normalized words in any order across fields', () => {
  const rows = [sample('雪山'), sample('日落')]
  assert.deepEqual(historyFilter(rows, '  暮色   ＦＩＬＭ  日落 长焦', false, []).visible, [rows[1]])
  assert.deepEqual(historyFilter(rows, '长焦 山谷', false, []).visible, [])
  assert.deepEqual(historyFilter(rows, '  \t　', false, []).visible, rows)
})

test('history review respects both filters, keeps prior check order, and never substitutes unrelated photos', () => {
  const rows = [sample('雪山'), sample('日落'), sample('山谷', false)]
  const checked = rows.map(historyRowKey).reverse()
  const filtered = historyFilter(rows, '山', true, checked)
  assert.deepEqual(filtered.visible, [rows[0]])
  assert.deepEqual(filtered.activeChecks, [historyRowKey(rows[0])])
  assert.deepEqual(filtered.liveChecks, checked)
  assert.deepEqual(historyFilter(rows, '雪山', true, checked.slice(0, 2)).activeChecks, [])
  assert.deepEqual(historyFilter(rows, '', false, filtered.liveChecks).activeChecks, checked)
})

test('re-importing a work pack never reconnects stale row selections', () => {
  const first = sample('work-pack:import')
  const checked = [historyRowKey(first)]
  const reimport = historyFilter([{ ...first, createdAt: 2 }], '', false, checked)
  assert.equal(reimport.byKey.has(checked[0]), false)
  assert.deepEqual(reimport.liveChecks, [])
  assert.deepEqual(historyFilter([{ ...first, retained: false }], '', false, checked).activeChecks, checked)
})

test('removing a pack checks the exact import and keeps a replacement or the rest of the list untouched', () => {
  const first = sample('work-pack:reused')
  const next = { ...first, createdAt: 50 }
  const other = sample('other')
  const rows = [next, other]
  assert.throws(() => removeHistoryRecord(rows, first), HistoryEntryChanged)
  assert.throws(() => removeHistoryRecord([], first), HistoryEntryChanged)
  assert.deepEqual(removeHistoryRecord(rows, next), [other])
  assert.deepEqual(rows, [next, other])
})

test('retention never inherits a stale toggle even when the new value already matches', () => {
  const item = sample('work-pack:reused')
  const next = { ...item, createdAt: 50 }
  for (const desired of [true, false]) {
    assert.throws(() => retainHistoryRecord([next], item.id, desired, item.createdAt), HistoryEntryChanged)
  }
  const rows = [next]
  assert.equal(retainHistoryRecord(rows, next.id, true, next.createdAt), rows)
  assert.equal(retainHistoryRecord(rows, next.id, false, next.createdAt)[0].retained, false)
  assert.equal(next.retained, true)
})
