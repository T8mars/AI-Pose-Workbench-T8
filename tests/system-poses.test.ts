import maintained from '../src/api/maintainedAssets.json'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ANGLES, buildPoseGroups, isNsfwPose, posesQuery } from '../src/api/gallery'
import { systemPoses } from '../src/api/systemPoses'
import { poseImagePath, poseThumbPath } from '../src/lib/recipeImages'
import type { PoseItem } from '../src/types/gallery'

test('the shipped P080 group extends the unmodified upstream gallery just once', async (t) => {
  const upstream = JSON.parse(readFileSync('data/pose-zh.json', 'utf8')) as PoseItem[]
  const before = buildPoseGroups(upstream)
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/data/pose-zh.json')
    return Response.json(upstream)
  })
  assert.equal(typeof posesQuery.queryFn, 'function')
  if (typeof posesQuery.queryFn !== 'function') throw new Error('missing pose query')
  const groups = await posesQuery.queryFn({} as never)
  assert.equal(groups.groups.length, buildPoseGroups([...before.items, ...systemPoses, ...maintained.pose as PoseItem[]]).groups.length)
  assert.equal(groups.items.length, upstream.length + 5 + maintained.pose.length)
  assert.deepEqual(groups.items.slice(0, upstream.length), upstream)
  const group = groups.groups.find(g => g.number === 'P080' && g.system === '全身单人・标准系')
  assert.ok(group)
  assert.equal(group.name, '踏台回望')
  assert.equal(isNsfwPose(group), false)
  assert.deepEqual(group.order.map(item => item.角度), ANGLES)
  assert.equal(new Set(groups.items.map(item => item.id)).size, groups.items.length)
})

test('P080 exposes different real white/depth assets for each of its five angles', () => {
  for (const pose of systemPoses) {
    assert.notEqual(pose.source, 'upload')
    for (const [asset, magic] of [
      [poseImagePath(pose, false), '89504e470d0a1a0a'],
      [poseThumbPath(pose, false), 'ffd8ff'],
      [poseImagePath(pose, true), '52494646'],
      [poseThumbPath(pose, true), '52494646'],
    ] as const) {
      assert.match(asset, /^assets\/system-poses\/(img|thumbs)\//)
      const bytes = readFileSync('public/' + asset)
      assert.equal(bytes.subarray(0, magic.length / 2).toString('hex'), magic)
      if (magic === '52494646') {
        assert.match(asset, /\/depth\/.*\.webp$/)
        assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
      }
    }
  }
})
