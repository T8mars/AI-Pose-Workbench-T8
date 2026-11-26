import maintained from '../src/api/maintainedAssets.json'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { costumesQuery, isNsfwCostume } from '../src/api/gallery'
import { systemCostumes } from '../src/api/systemCostumes'
import { costumeSourceId } from '../src/lib/costumeSources'
import type { CostumeItem } from '../src/types/gallery'

test('T8 outfit ships once as a sensitive system asset, not as an upstream or uploaded record', async (t) => {
  const all = ['/data/costume-zh.json', '/data/costume-anime-zh.json', '/data/costume-gia-anime-zh.json', '/data/costume-shisei-zh.json']
  const data = Object.fromEntries(all.map(path => [path, JSON.parse(readFileSync('.' + path, 'utf8')) as CostumeItem[]]))
  const existing = all.flatMap(path => data[path])
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    assert.ok(Object.hasOwn(data, path))
    return Response.json(data[path])
  })
  assert.equal(typeof costumesQuery.queryFn, 'function')
  if (typeof costumesQuery.queryFn !== 'function') throw new Error('Missing costumes query')
  const loaded = await costumesQuery.queryFn({} as never)
  assert.deepEqual(loaded.slice(0, existing.length), existing)
  assert.equal(loaded.length, existing.length + systemCostumes.length + maintained.costume.length)
  const matches = loaded.filter(x => x.id === 'T8-SXY-LOCAL-001' && x.检索.includes('梅酒红'))
  assert.equal(matches.length, 1)
  const item = matches[0]
  assert.equal(item.分类, '性感穿搭')
  assert.equal(item.来源, '系统原创')
  assert.equal(costumeSourceId(item), 'system')
  assert.equal(isNsfwCostume(item), true)
  assert.equal(loaded.filter(x => !isNsfwCostume(x)).some(x => x.id === item.id), false)
  assert.equal(item.原图, item.预览图)
  assert.notEqual(item.缩略图, item.原图)
  for (const relative of [item.原图, item.缩略图]) {
    assert.match(relative, /^assets\/system-costumes\//)
    const file = readFileSync('public/' + relative)
    assert.equal(file.toString('ascii', 0, 4), 'RIFF')
    assert.equal(file.toString('ascii', 8, 12), 'WEBP')
  }
})
