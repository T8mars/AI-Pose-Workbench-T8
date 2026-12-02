import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planSerialRecipes, SerialPoolTooSmall } from '../src/lib/randomRecipe'
import { batchProvider, canDispatchBatchSubmission, holdSerialAfter, restoreBatch, serialHead, type BatchItem, type SeedanceBatch, type SeedanceQueue } from '../src/lib/seedanceBatch'
import type { CostumeItem, GenerationSnapshot, PortraitItem, PoseItem, RecipeState } from '../src/types/gallery'

const pose = (id: string, number: string, angle = '正面') => ({ id, 姿势编号: number, 角度: angle, 体系: '全身单人・标准系', 分类: '站姿' }) as PoseItem
const portrait = (id: string) => ({ id, 分区: '正脸', 发长: '短发' }) as PortraitItem
const costume = (id: string) => ({ id, source: 'system', 一级分类: '现实', 分类: '日常' }) as CostumeItem
const recipe = { pose: pose('a-front','A'), portrait: portrait('face-a'), costume: costume('dress-a'), extraImages: [] } as RecipeState
const pool = {
  poses: [pose('a-side','A','侧面'), pose('b-side','B','侧面'), pose('b-front','B'), pose('c-front','C')],
  portraits: [portrait('face-a'), portrait('face-b'), portrait('face-c')],
  costumes: [costume('dress-a'), costume('dress-b'), costume('dress-c')],
}
test('RunningHub serial recipe starts with current values, changes only selected slots with no duplicate pose groups', () => {
  const rows = planSerialRecipes(recipe, 3, { pose: 'similar', portrait: 'similar' }, pool, true, () => 0)
  assert.deepEqual(rows.map(r => [r.pose?.id,r.portrait?.id,r.costume?.id]), [
    ['a-front','face-a','dress-a'], ['b-front','face-b','dress-a'], ['c-front','face-c','dress-a'],
  ])
  assert.equal(rows[1].pose?.useDepth, true)
  assert.equal(recipe.pose?.useDepth, undefined)
})
test('serial planning blocks empty scopes and insufficient distinct choices; does not silently repeat a pose', () => {
  assert.throws(() => planSerialRecipes(recipe, 3, {}, pool, false))
  assert.throws(() => planSerialRecipes(recipe, 4, { pose: 'all' }, pool, false), (e: unknown) => e instanceof SerialPoolTooSmall && e.slot === 'pose' && e.count === 2)
  assert.throws(() => planSerialRecipes({ ...recipe, costume: { ...costume('upload'), source: 'upload' } }, 2, { costume: 'similar' }, pool, false), SerialPoolTooSmall)
  assert.deepEqual(planSerialRecipes(recipe, 3, { costume: 'similar' }, pool, false, () => 0).map(r => r.costume?.id), ['dress-a','dress-b','dress-c'])
})
const item = (id: string, status: BatchItem['status'] = 'queued'): BatchItem => ({ id, status, confirmation: 'live' })
const batch = (id: string, first: BatchItem[], serial = false, provider = 'runninghub-cn'): SeedanceBatch => ({
  id, items: first, serial: serial ? true : undefined, paused: false, createdAt: 0,
  snapshot: { settings: { activeProvider: provider } } as GenerationSnapshot, summary: id,
})
const queue = (...batches: SeedanceBatch[]): SeedanceQueue => ({ batches, paused: false })
const a = (id: string) => ['s1','s2','normal','g'].includes(id)
test('only the first incomplete serial job may dispatch, and only after a result has been saved', () => {
  const current = (status: BatchItem['status']) => batch('serial',[item('s1',status),item('s2')],true)
  for (const status of ['queued','preparing','submitting','running','unknown','attention','failed'] as const) {
    const b = current(status)
    assert.equal(canDispatchBatchSubmission(queue(b),b,b.items[1],new Set(),a),false,status)
  }
  const done = current('done')
  assert.equal(canDispatchBatchSubmission(queue(done),done,done.items[1],new Set(['s1']),a),false)
  assert.equal(canDispatchBatchSubmission(queue(done),done,done.items[1],new Set(),a),true)
  assert.equal(canDispatchBatchSubmission(queue(done),done,done.items[1],new Set(),a,'runninghub-cn'),false)
})
test('same region manual jobs and the serial loop cannot overlap; ordinary and other-region dispatch unchanged', () => {
  const serial = batch('serial',[item('s1'),item('s2')],true)
  const regular = batch('manual',[item('normal')])
  const global = batch('global',[item('g')],false,'runninghub-global')
  assert.equal(batchProvider(serial),'runninghub-cn')
  const q = queue(regular,serial,global)
  assert.equal(canDispatchBatchSubmission(q,serial,serial.items[0],new Set(),a),true)
  assert.equal(canDispatchBatchSubmission(q,regular,regular.items[0],new Set(),a),false)
  assert.equal(canDispatchBatchSubmission(q,global,global.items[0],new Set(),a),true)
  regular.items[0].status='running'
  assert.equal(canDispatchBatchSubmission(q,serial,serial.items[0],new Set(),a),false)
  assert.equal(canDispatchBatchSubmission(queue(regular),regular,regular.items[0],new Set(),a),true)
})
test('a 421, uncertainty or fetch failure retains later variants without automatic authorization; reload does not grant new authorization', () => {
  const stopped = batch('serial',[item('s1','failed'),item('s2')],true)
  const next = holdSerialAfter(queue(stopped), 's1')
  assert.equal(serialHead(next.batches[0])?.id,'s1')
  assert.equal(next.batches[0].items[1].confirmation,undefined)
  assert.equal(next.batches[0].items[1].status,'queued')
  const unsure = restoreBatch(batch('serial',[item('s1','submitting'),item('s2')],true))!
  assert.equal(serialHead(unsure)?.status,'unknown')
  assert.equal(canDispatchBatchSubmission(queue(unsure),unsure,unsure.items[1],new Set(),a),false)
})
