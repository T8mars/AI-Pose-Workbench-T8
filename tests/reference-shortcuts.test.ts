import assert from 'node:assert/strict'
import { test } from 'node:test'
import { REFERENCE_STARS_LIMIT, StarCapacityError, shortcutKey, normalizeReferenceShortcuts, resolveShortcuts, updateReferenceShortcuts } from '../src/lib/referenceShortcuts'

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

test('repeat add and stale remove preserve the intended state across tabs', () => {
  const item = { source: 'builtin', id: 'P01' } as const
  const change = (current: ReturnType<typeof normalizeReferenceShortcuts> | undefined, desired: boolean) =>
    updateReferenceShortcuts(current, 'pose', 'starred', item, desired)
  const first = change(undefined, true)
  assert.deepEqual(change(first, true), first)
  const removed = change(first, false)
  assert.deepEqual(change(removed, false).pose.starred, [])
})

test('at capacity only the confirmed oldest star may be displaced', () => {
  const ref = (i: number) => ({ source: 'custom' as const, id: String(i) })
  const items = Array.from({ length: REFERENCE_STARS_LIMIT }, (_, i) => ref(i))
  const state = normalizeReferenceShortcuts({ portrait: { recent: [], starred: items } })
  const add = (confirmation?: string) =>
    updateReferenceShortcuts(state, 'portrait', 'starred', ref(200), true, confirmation)
  const oldest = shortcutKey(items[items.length - 1])
  assert.throws(() => add(), (error: unknown) => error instanceof StarCapacityError && error.oldest === oldest)
  assert.throws(() => add('builtin:' + items[items.length - 1].id), StarCapacityError)
  assert.deepEqual(add(oldest).portrait.starred, [ref(200), ...items.slice(0, -1)])
  assert.deepEqual(state.portrait.starred, items)
  assert.deepEqual(updateReferenceShortcuts(state, 'portrait', 'starred', items[0], true), state)
})

test('writes store only valid references, not names or image data, even before a reload', () => {
  const item = { source: 'custom', id: 'sample', caption: 'private', thumbnail: 'blob:local' } as const
  for (const field of ['recent', 'starred'] as const) {
    const added = updateReferenceShortcuts(undefined, 'costume', field, item)
    assert.deepEqual(added.costume[field], [{ id: 'sample', source: 'custom' }])
    assert.deepEqual(updateReferenceShortcuts(added, 'costume', field, { ...item, id: '  ' }), added)
  }
})
