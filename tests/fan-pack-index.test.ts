import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyFanCollection, FanPackCapacity, FanPackConflict, FanPackOverlap, legacyFanPack, MAX_PRIVATE_MEDIA_BYTES, withFanAlbum, withoutFanAlbum } from '../src/lib/fanPackIndex'

const items = (start: number) => Array.from({length:100}, (_, i) => ({
  id: 'T8-OUTFIT-R2-' + String(start+i).padStart(3,'0'), bytes: 146000, fanDigest: 'fixture-' + (start+i),
}))
test('private albums classify the three existing formats and add a fourth set of 100', () => {
  const starts = [501, 1201, 1301, 1401]
  const a = starts.map(items)
  const profiles = a.map((x,i) => i < 3 ? legacyFanPack(x[0].id) : {id:'additional',title:'Test',category:'Test'})
  let stored = emptyFanCollection<(typeof a)[number][number]>()
  for (let i=0;i<a.length;i++) {
    const added = withFanAlbum(stored, profiles[i], a[i])
    assert.equal(added.added.length, 100)
    stored = added.state
  }
  assert.deepEqual(stored.albums.map(album => album.title), ['泳装','空姐装','女仆装','Test'])
  assert.equal(stored.total, 400)
  assert.ok(stored.bytes < MAX_PRIVATE_MEDIA_BYTES)
  assert.equal(withFanAlbum(stored, profiles[0], a[0]).state, stored)
  const removed = withoutFanAlbum(stored, profiles[1].id)
  assert.equal(removed.removed.length,100)
  assert.equal(removed.state.total,300)
  assert.equal(removed.state.bytes,stored.bytes - 100 * 146000)
  assert.deepEqual(removed.state.albums.map(album => album.id), [profiles[0].id, profiles[2].id, profiles[3].id])
})

test('private album insert is non-mutating on collisions, partial overlap or actual byte budget', () => {
  const base = items(501)
  const info = legacyFanPack(base[0].id)
  const {state} = withFanAlbum(emptyFanCollection(), info, base)
  const another = {id:'other',title:'Other',category:'Other'}
  assert.throws(() => withFanAlbum(state, another, [{...base[0],fanDigest:'different'}]), FanPackConflict)
  assert.throws(() => withFanAlbum(state, another, [base[0],...items(1401)]), FanPackOverlap)
  assert.throws(() => withFanAlbum(state, another, [{...items(1401)[0],bytes:MAX_PRIVATE_MEDIA_BYTES}]), FanPackCapacity)
  assert.equal(state.albums.length,1)
  assert.equal(state.total,100)
  assert.equal(state.albums[0].items.length,100)
})

