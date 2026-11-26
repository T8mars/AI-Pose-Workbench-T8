import assert from 'node:assert/strict'
import { test } from 'node:test'
import { customReference, poseImagePath, poseThumbPath, recipeBackup } from '../src/lib/recipeImages'
import { seedanceReferences } from '../src/services/seedance'

test('custom references retain their native slot types and use uploaded originals', () => {
  const portrait = customReference('portrait', 'Face', 'data:image/png;base64,ZmFjZQ==', 32, 32, 4)
  const costume = customReference('costume', 'Outfit', 'data:image/png;base64,b3V0Zml0', 32, 32, 6)
  const pose = customReference('pose', 'Pose', 'data:image/png;base64,cG9zZQ==', 32, 32, 4)
  assert.equal(portrait.分区, '自定义脸谱')
  assert.equal(costume.分类, '自定义服装')
  assert.equal(pose.体系, '自定义姿势')
  assert.equal(pose.角度, '')
  assert.equal(poseImagePath(pose, true), pose.原图)
  assert.equal(poseThumbPath(pose, true), pose.缩略图)
  assert.equal(new Set([portrait.id, costume.id, pose.id]).size, 3)
  const recipe = { portrait, costume, pose }
  assert.deepEqual(seedanceReferences(recipe).map((ref) => ref.source), [portrait.原图, costume.原图, pose.原图])
  assert.deepEqual(recipeBackup(recipe), { portrait: null, costume: null, pose: null, extraImages: [], workflowImages: {} })
})
