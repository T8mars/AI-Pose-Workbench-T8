import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movePoseSequence, planExplicitPoseSequence, PoseSequenceError, poseSequenceKey, validPoseSequenceLength } from '../src/lib/poseSequence'
import type { PoseItem, RecipeState } from '../src/types/gallery'

const pose = (id: string): PoseItem => ({ id, 体系: 'test', 姿势编号: id, 分类: '站姿', 姿势名称: id, 角度: '正面',
  原图: 'img/' + id + '.png', 缩略图: 'thumbs/' + id + '.png', 检索: id })
const source = [pose('A'), pose('B'), pose('C'), pose('D')]
const base = { pose: source[0], portrait: { id: 'fixed-face' }, costume: { id: 'fixed-outfit' }, extraImages: [] } as unknown as RecipeState
const rows = source.map(item => ({ id: item.id, pose: item }))

test('explicit pose plans freeze fixed slots, preserve requested order and keep selected depth', () => {
  const moved = movePoseSequence(rows, 1, -1)
  moved[0] = { ...moved[0], pose: { ...moved[0].pose, useDepth: true } }
  const plan = planExplicitPoseSequence(base, moved, source, true)
  assert.deepEqual(plan.map(recipe => recipe.pose?.id), ['B', 'A', 'C', 'D'])
  assert.equal(plan[0].pose?.useDepth, true)
  assert.equal(plan[1].pose?.useDepth, false)
  assert.ok(plan.every(recipe => recipe.costume?.id === 'fixed-outfit' && recipe.portrait?.id === 'fixed-face'))
  plan[0].costume!.id = 'changed'
  assert.equal(plan[1].costume?.id, 'fixed-outfit')
  assert.equal(base.costume?.id, 'fixed-outfit')
  assert.equal(rows[0].pose.id, 'A')
  assert.ok(validPoseSequenceLength(4) && !validPoseSequenceLength(11))
})

test('missing, duplicated or restricted poses are never silently substituted', () => {
  assert.throws(() => planExplicitPoseSequence(base, rows, source.slice(1), true),
    err => err instanceof PoseSequenceError && err.reason === 'missing' && err.item === 'A')
  assert.throws(() => planExplicitPoseSequence(base, [rows[0], rows[0], rows[1]], source, true),
    err => err instanceof PoseSequenceError && err.reason === 'duplicate')
  assert.throws(() => planExplicitPoseSequence({ ...base, costume: { ...base.costume!, 敏感: true } }, rows, source, true),
    err => err instanceof PoseSequenceError && err.reason === 'restricted')
  assert.notEqual(poseSequenceKey(source[0]), poseSequenceKey({ ...source[0], useDepth: true }))
  const upload = { ...source[0], source: 'upload' as const }
  assert.equal(poseSequenceKey(upload), poseSequenceKey({ ...upload, useDepth: true }))
})
