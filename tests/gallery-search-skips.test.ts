import assert from 'node:assert/strict'
import test from 'node:test'
import { activePoseCatalog } from '../src/api/gallery'
import { galleryMatcher } from '../src/lib/gallerySearch'
import { parsePoseSkips, skippedPose } from '../src/lib/poseSkips'
import type { CostumeItem, PortraitItem, PoseItem } from '../src/types/gallery'

const catalog = ['正面', '侧面', '斜侧', '俯视', '仰视'].map((angle, i) => ({
  id: 'P010_' + i, 姿势编号: 'P010', 姿势名称: '回头', 角度: angle, 分类: '站姿', 体系: '单人', 检索: '右手握杆'
} as PoseItem))

test('each view must match every term before grouping, even for full-width or reversed queries', () => {
  const matches = (term: string) => catalog.filter(galleryMatcher(term, 'zh')).map(p => p.id)
  assert.deepEqual(matches('Ｐ０１０　俯视  右手握杆'), ['P010_3'])
  assert.deepEqual(matches('右手握杆 俯视 p010'), ['P010_3'])
  assert.deepEqual(matches('俯视 侧面'), [])
  assert.deepEqual(matches('回头 不遮脸'), [])
  assert.equal(matches('   ').length, 5)
})
test('mixed portrait and costume fields match; binary sources and URLs are not indexed', () => {
  const outfit = { id: 'dress', source:'system', 标签: ['白色','长裙'], 关键词: 'linen', 服装名称:'褶边', 预览图:'secret' } as CostumeItem
  const portrait = { id:'face', 标题:'春日', 分区:'正脸', 发长:'短发', 发型名称:'日系', 原图:'secret' } as PortraitItem
  assert.equal(galleryMatcher('T8设计款 白色 ＬＩＮＥＮ 长裙', 'th')(outfit),true)
  assert.equal(galleryMatcher('短发 日系','zh')(portrait),true)
  assert.equal([portrait,outfit].some(galleryMatcher('secret','en')),false)
})
test('a skip only affects one built-in view, including its depth, never an upload or other angles', () => {
  const ids = parsePoseSkips('["P010_1"]')
  const active = activePoseCatalog(catalog, ids)
  assert.equal(active.groups.length,1)
  assert.deepEqual(active.items.map(p=>p.角度),['正面','斜侧','俯视','仰视'])
  assert.deepEqual(active.skippedViews, [catalog[1]])
  assert.equal(active.groups[0].angles['侧面'], undefined)
  assert.equal(skippedPose({...catalog[1],useDepth:true}, ids),true)
  assert.equal(skippedPose({...catalog[1],source:'upload'}, ids),false)
  assert.equal(activePoseCatalog(active.allItems,parsePoseSkips(null)).groups[0].order.length,5)
  assert.throws(()=>parsePoseSkips('[null]'))
})
