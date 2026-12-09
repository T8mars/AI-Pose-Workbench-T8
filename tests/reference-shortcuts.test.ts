import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeReferenceShortcuts, resolveShortcuts, updateReferenceShortcuts } from '../src/lib/referenceShortcuts'

test('recent selections are last-use ordered, deduplicated and capped at ten per slot', () => {
  let state = normalizeReferenceShortcuts()
  for (let n = 0; n < 12; n++) state = updateReferenceShortcuts(state, 'pose', 'recent', { id: 'pose-' + n, source: 'builtin' })
  state = updateReferenceShortcuts(state, 'pose', 'recent', { id: 'pose-4', source: 'builtin' })
  assert.deepEqual(state.pose.recent.map(entry => entry.id), [4,11,10,9,8,7,6,5,3,2].map(n=>'pose-'+n))
  assert.deepEqual(state.portrait.recent, [])
  assert.deepEqual(state.costume.recent, [])
})

test('matching IDs keep source; deleted and not currently visible entries never resolve', () => {
  const publicRef = { source: 'builtin', id: 'same' } as const
  const privateRef = { source: 'custom', id: 'same' } as const
  let state = updateReferenceShortcuts(undefined, 'costume', 'starred', publicRef)
  state = updateReferenceShortcuts(state, 'costume', 'starred', privateRef)
  assert.deepEqual(state.costume.starred, [privateRef, publicRef])
  assert.deepEqual(resolveShortcuts([publicRef], state.costume.starred, entry => entry), [publicRef])
  state = updateReferenceShortcuts(state, 'costume', 'starred', privateRef)
  assert.deepEqual(state.costume.starred, [publicRef])
})

test('persistent shortcuts normalize unknown state without preserving embedded private names or media', () => {
  const item = { id:'sample',source:'custom',privateName:'never save',imageUrl:'https://fixture.invalid/', }
  const loaded = normalizeReferenceShortcuts({ pose: { recent:[item,item,{ id:'fan',source:'fan' }], starred:null } } as never)
  assert.deepEqual(loaded.pose, { recent:[{ id:'sample',source:'custom' }], starred:[] })
})
