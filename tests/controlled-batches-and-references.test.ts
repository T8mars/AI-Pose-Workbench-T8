import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceBatchSubmission, authorizeBatchItems, pauseBatchSubmissions, restoreBatch, type SeedanceBatch } from '../src/lib/seedanceBatch'
import { requestReferencePlan, referencedPictureNumbers, referenceNumberChanges } from '../src/lib/requestReferences'
import { uploadedReferences } from '../src/lib/recipeImages'
import type { RecipeState } from '../src/types/gallery'

test('authorization is scoped, preparing is reversible, and pause cannot reset a sending or accepted job', () => {
  const batch = { items: [
    { id: 'A1', status: 'running' }, { id: 'A2', status: 'queued' },
    { id: 'B1', status: 'queued' }, { id: 'U1', status: 'unknown' },
  ] } as SeedanceBatch
  const disk = { paused: false, batches: [batch] }
  const authorized = authorizeBatchItems(disk, new Set(['A2', 'U1']), 'click')
  assert.deepEqual(authorized.batches[0].items.map(item => item.confirmation), [undefined, 'click', undefined, undefined])
  assert.equal(advanceBatchSubmission(authorized, 'B1', 'click', { status: 'preparing' }), authorized)
  const preparing = advanceBatchSubmission(authorized, 'A2', 'click', { status: 'preparing' })
  assert.equal(preparing.batches[0].items[1].status, 'preparing')
  const interrupted = structuredClone(preparing.batches[0])
  interrupted.items[1].uploadAccess = 401
  assert.equal('uploadAccess' in restoreBatch(interrupted)!.items[1], false)
  assert.deepEqual(restoreBatch(preparing.batches[0])!.items[1], { id: 'A2', status: 'queued', confirmation: undefined, error: undefined, failure: undefined, runningHubRejection: undefined })
  const paused = pauseBatchSubmissions(preparing)
  assert.deepEqual(paused.batches[0].items.map(item => item.status), ['running', 'queued', 'queued', 'unknown'])
  assert.equal(paused.paused, false)
  const reenabled = { ...paused, submissionPaused: false }
  assert.equal(advanceBatchSubmission(reenabled, 'A2', 'click', { status: 'preparing' }), reenabled)
  const sending = advanceBatchSubmission(preparing, 'A2', 'click', { status: 'submitting' })
  assert.equal(advanceBatchSubmission(sending, 'A2', 'click', { status: 'submitting' }), sending)
  assert.equal(pauseBatchSubmissions(sending).batches[0].items[1].status, 'submitting')
  assert.equal(restoreBatch(sending.batches[0])!.items[1].status, 'unknown')
})

test('request positions follow selected variants and the optional last sheet; manual references are compared, not rewritten', () => {
  const refs = uploadedReferences('fixture', '/ref.png', 1, 1, 9)
  const recipe: RecipeState = {
    ...refs, costume: { ...refs.costume, selectedView: 'side', 预览图: '/side.png' },
    pose: { ...refs.pose, source: undefined, 角度: '俯视', 原图: '/img/pose.jpg', useDepth: true },
    extraImages: [{ id: 'ex', name: '场景', url: '/extra.png' }, { id: 'empty', name: 'empty', url: '' }],
  }
  const plan = requestReferencePlan(recipe, true)
  assert.deepEqual(plan.map(item => item.kind === 'sheet' ? item.kind : item.source), ['/ref.png', '/side.png', 'img/depth/pose.webp', '/extra.png', 'sheet'])
  const prompt = '出图2张。按图二、参考图３、<Picture 5>、图10，略过图2D。'
  const numbers = referencedPictureNumbers(prompt)
  assert.deepEqual(numbers, [2, 3, 5, 10])
  const old = { provider: 'seedance' as const, refs: plan }
  const current = { provider: 'runninghub-cn' as const, refs: requestReferencePlan({ ...recipe, costume: null }, false) }
  assert.deepEqual(referenceNumberChanges(numbers, current, old).map(({ number, before, after }) => [number, before?.kind, after?.kind]),
    [[2, 'costume', 'pose'], [3, 'pose', 'extra'], [5, 'sheet', undefined], [10, undefined, undefined]])
  assert.equal(referencedPictureNumbers(prompt)[0], 2)
})
