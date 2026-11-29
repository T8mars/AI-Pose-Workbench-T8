import assert from 'node:assert/strict'
import { test } from 'node:test'
import { posesQuery } from '../src/api/gallery'
import maintained from '../src/api/maintainedAssets.json'

test('Repaired P087 is selectable as one group of five; P088 and upstream entries stay intact', async (t) => {
  const upstream = { ...maintained.pose[0], id: 'upstream-index-P087', 姿势编号: 'P087', 体系: '全身单人・标准系' }
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([upstream])))
  const result = await posesQuery.queryFn!({} as never)
  assert.equal(maintained.pose.filter((item) => item.姿势编号 === 'P087').length, 5)
  assert.equal(result.items.filter((item) => item.id.startsWith('t8_editorial_P087_')).length, 5)
  assert.equal(result.groups.some((group) => group.items.some((item) => item.id.startsWith('t8_editorial_P087_'))), true)
  assert.equal(result.items.filter((item) => item.id.startsWith('t8_editorial_P088_')).length, 5)
  assert.equal(result.items.filter((item) => /^t8_editorial_P(?:08[1-9]|09\d|1[0-7]\d|180)_/.test(item.id)).length, 500)
  assert.ok(result.items.some((item) => item.id === upstream.id))
})
