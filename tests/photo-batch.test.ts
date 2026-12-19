import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  abandonedTracking, advanceBatchSubmission, appendBatch, authorizeBatchItems, authorizedQueueIds, batchHasPending, canDispatchBatchSubmission,
  batchLookupFailure, canSkipUnsent, discardBatchTracking, skipBatchItem, verifiedBatchArchive, BatchPrivacyChanged,
  createPhotoBatch, holdSerialAfter, nextBatchJob, pauseBatchSubmissions, preparationKey, restoreBatch,
  serialHead, skipUnsent, type BatchItem, type BatchProvider, type PhotoBatchPlan, type SeedanceBatch,
} from '../src/lib/seedanceBatch'
import { snapshotGeneration } from '../src/lib/generationSnapshot'
import type { ApiConfig, RecipeState, GenerationHistoryItem } from '../src/types/gallery'

const config = (provider: BatchProvider) => ({
  activeProvider: provider, providers: { [provider]: { apiKey: 'do-not-persist', model: 'test', customModel: '' } },
}) as ApiConfig
function plan(count = 3, serial = true, hold = false): PhotoBatchPlan {
  const portrait = { source: 'upload', id: 'face', 原图: 'data:image/png;base64,AA==' } as RecipeState['portrait']
  const extraImages = [{ id: 'room', name: 'room', url: 'data:image/png;base64,AQ==' }]
  const rows = Array.from({ length: count }, (_, i) => ({
    label: '镜头 ' + (i + 1), prompt: 'shot ' + i,
    recipe: {
      portrait, extraImages, pose: { id: 'pose-' + i }, costume: { id: 'dress-' + i },
      workflowImages: { private: { id: 'local', name: 'only', url: 'excluded' } },
    } as RecipeState,
  }))
  return { rows, title: '旅拍', serial, hold }
}
const make = (input: PhotoBatchPlan, provider: BatchProvider = 'seedance') =>
  createPhotoBatch(input, (recipe, prompt) => snapshotGeneration(recipe, config(provider), prompt))
const queue = (...batches: SeedanceBatch[]) => ({ batches, paused: false })
const allowed = () => true

test('a serial preparation failure may be skipped while paused; later rows still require fresh authorization', async () => {
  for (const failure of ['prepare', 'reference-layout', 'access'] as const) {
    const batch = await make(plan(20))
    const [first, second] = batch.items
    Object.assign(first, { status: 'failed', failure, confirmation: undefined })
    const stopped = pauseBatchSubmissions(holdSerialAfter(queue(batch), first.id))
    assert.equal(serialHead(stopped.batches[0])?.id, first.id)
    const skipped = skipBatchItem(stopped, first.id, stopped)
    assert.equal(skipped.submissionPaused, true)
    assert.equal(skipped.batches[0].items[0].skipped, true)
    assert.equal(skipped.batches[0].items[0].failure, undefined)
    assert.equal(serialHead(skipped.batches[0])?.id, second.id)
    const resumed = { ...skipped, submissionPaused: false }
    assert.equal(authorizedQueueIds(resumed, new Set([second.confirmation!])).size, 0)
    const approved = authorizeBatchItems(resumed, new Set([second.id]), 'new')
    assert.deepEqual([...authorizedQueueIds(approved, new Set(['new']))], [second.id])
  }
})

test('a remote failure, a rejection, or a known receipt cannot be marked as an unsent skip', async () => {
  const [row] = (await make(plan())).items
  for (const failure of ['rejected', 'save', 'remote', 'query', 'download'] as const) {
    assert.equal(canSkipUnsent({ ...row, status: 'failed', failure }), false)
  }
  const task = { provider: 'seedance', taskId: 'already-sent' } as BatchItem['task']
  assert.equal(canSkipUnsent({ ...row, status: 'failed', failure: 'prepare', task }), false)
})

test('stale skip and discard confirmations cannot act on another attempt or a replaced receipt', async () => {
  const observed = queue(await make(plan()))
  const row = observed.batches[0].items[0]
  const current = structuredClone(observed)
  const changed = current.batches[0].items[0]
  changed.attemptGroup = 'another-attempt'
  assert.throws(() => skipBatchItem(current, row.id, observed), /所选任务已改变/)
  changed.attemptGroup = row.attemptGroup
  row.status = changed.status = 'attention'
  row.task = { provider: 'seedance', taskId: 'first' } as BatchItem['task']
  changed.task = { provider: 'seedance', taskId: 'next' } as BatchItem['task']
  assert.throws(() => discardBatchTracking(current, row.id, observed), /所选任务已改变/)
  assert.equal(changed.status, 'attention')
})

test('failed re-query of an already fetched image remains save-only instead of enabling another paid attempt', () => {
  const lookup = { terminal: true, aborted: false, unsaved: false, download: false }
  assert.deepEqual(batchLookupFailure(lookup), { status: 'failed', failure: 'remote' })
  for (const extra of [{}, { terminal: false, aborted: true }, { terminal: false, download: true }]) {
    assert.deepEqual(batchLookupFailure({ ...lookup, ...extra, unsaved: true }), { status: 'attention', failure: 'save' })
  }
})

test('director freezes independent prompts and recipe envelopes in plan order, without provider secrets or workflow files', async () => {
  const input = plan()
  const batch = await make(input)
  input.rows[0].recipe.portrait!.id = 'changed'
  input.rows[1].recipe.pose!.id = 'changed'
  input.rows[2].prompt = 'changed'
  assert.equal(batch.director?.title, '旅拍')
  assert.equal(new Set(batch.items.map(job => preparationKey(batch, job))).size, 3)
  assert.equal(new Set(batch.items.map(job => job.variant!.snapshot.recipe)).size, 3)
  assert.equal(new Set(batch.items.map(job => job.variant!.snapshot.recipe.portrait)).size, 1)
  for (const [i, job] of batch.items.entries()) {
    const { summary, snapshot } = job.variant!
    assert.equal(summary, '镜头 ' + (i + 1))
    assert.equal(snapshot.prompt, 'shot ' + i)
    assert.equal(snapshot.recipe.portrait?.id, 'face')
    assert.equal(snapshot.recipe.costume?.id, 'dress-' + i)
    assert.equal(snapshot.recipe.pose?.id, 'pose-' + i)
    assert.equal(snapshot.recipe.extraImages?.[0].id, 'room')
    assert.deepEqual(snapshot.recipe.workflowImages, {})
    assert.ok(job.confirmation)
  }
  assert.doesNotMatch(JSON.stringify(batch), /do-not-persist|excluded/)
  const normal = { ...batch, director: undefined, serial: undefined }
  assert.equal(preparationKey(normal, { id: 'legacy', status: 'queued' }), batch.id)
})

test('1–800 exposures are accepted; empty, oversized or partially captured plans never reach the queue', async () => {
  assert.equal((await make(plan(1))).items.length, 1)
  const large = await make(plan(800, false))
  assert.equal(new Set(large.items.map(item => item.id)).size, 800)
  assert.equal(large.items.at(-1)?.variant?.snapshot.prompt, 'shot 799')
  await assert.rejects(make(plan(0)), /800/)
  await assert.rejects(make(plan(801)), /800/)
  await assert.rejects(createPhotoBatch(plan(), async (recipe, prompt) => {
    if (prompt === 'shot 1') throw new Error('missing reference')
    return snapshotGeneration(recipe, config('seedance'), prompt)
  }), /missing reference/)
})

for (const provider of ['seedance', 'runninghub-cn', 'runninghub-global'] as const) {
  test(provider + ': serial saves before dispatch; explicit skips advance but never cancel an uncertain or sent task', async () => {
    const batch = await make(plan(), provider)
    const [first, second, third] = batch.items
    const q = queue(batch)
    const dispatch = (item: BatchItem) => canDispatchBatchSubmission(q, batch, item, new Set(), allowed)
    assert.equal(dispatch(first), true)
    assert.equal(dispatch(second), false)
    for (const status of ['submitting', 'running', 'attention', 'failed', 'unknown'] as const) {
      first.status = status
      assert.equal(skipUnsent(first), first)
      assert.equal(dispatch(second), false)
    }
    first.status = 'preparing'
    batch.items[0] = skipUnsent(first)
    assert.equal(serialHead(batch), second)
    assert.equal(dispatch(second), true)
    assert.equal(dispatch(third), false)
    assert.equal(advanceBatchSubmission(q, first.id, first.confirmation!, { status: 'submitting' }), q)
    second.status = 'done'
    assert.equal(dispatch(third), true)
    batch.items[2] = skipUnsent(third)
    assert.equal(serialHead(batch), undefined)
    assert.equal(batchHasPending(batch), false)
  })
  test(provider + ': parallel dispatch uses each row, manual hold never authorizes work, pause revokes all pending tokens', async () => {
    const batch = await make(plan(15, false, true), provider)
    const initial = appendBatch({ ...queue(), submissionPaused: true }, batch, true)
    assert.ok(batch.items.every(item => !item.confirmation))
    assert.throws(() => appendBatch(initial, batch, false), /暂停/)
    const selected = new Set(batch.items.map(job => job.id))
    const q = authorizeBatchItems({ ...initial, submissionPaused: false }, selected, 'click')
    const active = new Set<string>()
    for (const job of q.batches[0].items) {
      assert.equal(canDispatchBatchSubmission(q, q.batches[0], job, active, allowed), true)
      active.add(job.id)
    }
    const first = q.batches[0].items[0]
    const preparing = advanceBatchSubmission(q, first.id, 'click', { status: 'preparing' })
    const paused = pauseBatchSubmissions(preparing)
    assert.ok(paused.batches[0].items.every(job => !job.confirmation && job.status === 'queued'))
    const resumed = { ...paused, submissionPaused: false }
    assert.equal(advanceBatchSubmission(resumed, first.id, 'click', { status: 'preparing' }), resumed)
    assert.equal(nextBatchJob(resumed.batches[0].items, new Set(), new Set(), new Set(), new Set()), undefined)
  })
}

test('failure revokes unclaimed submissions, leaves in-flight requests untouched; reloading does not create a second request', async () => {
  const batch = await make(plan(4, false))
  const [first, second, third, fourth] = batch.items
  first.status = 'unknown'
  second.status = 'preparing'
  third.status = 'submitting'
  const stopped = holdSerialAfter(queue(batch), first.id)
  const rows = stopped.batches[0].items
  assert.deepEqual(rows.map(row => row.status), ['unknown', 'queued', 'submitting', 'queued'])
  assert.equal(rows[1].confirmation, undefined)
  assert.equal(rows[3].confirmation, undefined)
  assert.equal(advanceBatchSubmission(stopped, second.id, second.confirmation!, { status: 'submitting' }), stopped)
  assert.equal(advanceBatchSubmission(stopped, fourth.id, fourth.confirmation!, { status: 'preparing' }), stopped)
  const reloaded = restoreBatch(stopped.batches[0])!
  assert.equal(reloaded.items[2].status, 'unknown')
  assert.equal(nextBatchJob(reloaded.items, new Set(), new Set(), new Set(), new Set()), undefined)
})

test('a second window cannot preauthorize an out-of-order shot or replay the rest of an interrupted send', async () => {
  const batch = await make(plan())
  const [first, second, third] = batch.items
  assert.throws(() => authorizeBatchItems(queue(batch), new Set([third.id]), 'stale'), /当前轮/)
  first.status = 'submitting'
  const restored = restoreBatch(batch)!
  assert.equal(restored.items[0].status, 'unknown')
  assert.equal(restored.items[1].confirmation, undefined)
  assert.equal(advanceBatchSubmission(queue(restored), second.id, second.confirmation!, { status: 'preparing' }).batches[0], restored)
  restored.items[0].status = 'done'
  restored.items[1] = skipUnsent(restored.items[1])
  assert.equal(authorizeBatchItems(queue(restored), new Set([third.id]), 'explicit').batches[0].items[2].confirmation, 'explicit')
})

test('20 sequential exposures: only live grants count; pause and reload return remaining shots to manual confirmation', async () => {
  const batch = await make(plan(20))
  const first = batch.items[0]
  const live = new Set([first.confirmation!])
  first.status = 'running'
  assert.equal(authorizedQueueIds(queue(batch), live).size, 19)
  assert.equal(authorizedQueueIds(queue(batch), new Set()).size, 0)
  const paused = pauseBatchSubmissions(queue(batch))
  assert.equal(authorizedQueueIds({ ...paused, submissionPaused: false }, live).size, 0)
  assert.equal(paused.batches[0].items[0].status, 'running')
})

test('abandoning a missing or known receipt never replays it; 19 remaining shots require a new confirmation', async () => {
  for (const status of ['unknown','attention'] as const) {
    const batch = await make(plan(20))
    const [first, second] = batch.items
    first.status = status
    if (status === 'attention') first.task = { taskId: 'known', provider: 'seedance' } as BatchItem['task']
    const after = discardBatchTracking(queue(batch), first.id)
    const current = after.batches[0]
    const abandoned = current.items[0]
    assert.equal(abandonedTracking(abandoned), true)
    assert.equal(abandoned.skipped, undefined)
    assert.equal(abandoned.task, first.task)
    assert.equal(serialHead(current)?.id, second.id)
    assert.ok(current.items.every(item => !item.confirmation))
    const rest = new Set(current.items.slice(1).map(item => item.id))
    const resumed = authorizeBatchItems(after, rest, 'explicit')
    assert.deepEqual(authorizedQueueIds(resumed, new Set(['explicit'])), rest)
    assert.equal(canDispatchBatchSubmission(resumed, resumed.batches[0], second, new Set(), allowed), true)
  }
})

test('archive checks result and source privacy both before reading any image and after compression', async () => {
  const batch = await make(plan(1))
  const result = { id: 'shot', snapshot: batch.snapshot } as GenerationHistoryItem
  const rows = [{ result, position: 1 }]
  let packs = 0
  const pack = async () => { packs++; return Uint8Array.of(1) }
  await assert.rejects(verifiedBatchArchive(rows, async () => ({ 'result:shot': true }), pack), BatchPrivacyChanged)
  assert.equal(packs, 0)
  for (const key of ['job:shot', 'asset:face', 'result:shot']) {
    let checks = 0
    await assert.rejects(verifiedBatchArchive(rows, async () => ++checks === 1 ? {} : { [key]: true }, pack), BatchPrivacyChanged)
    assert.equal(checks, 2)
  }
  assert.equal(packs, 3)
  assert.deepEqual(await verifiedBatchArchive(rows, async () => ({}), pack), Uint8Array.of(1))
})

test('two windows cannot overwrite a grant or partially apply a stale cross-page selection', async () => {
  const batch = await make(plan(20, false, true))
  const observed = queue(batch)
  const [first, last] = [batch.items[0].id, batch.items[19].id]
  const granted = authorizeBatchItems(observed, new Set([first]), 'window-A', observed)
  assert.throws(() => authorizeBatchItems(granted, new Set([first, last]), 'window-B', observed), /所选任务已改变/)
  assert.equal(granted.batches[0].items[0].confirmation, 'window-A')
  assert.equal(granted.batches[0].items[19].confirmation, undefined)
  // A disjoint confirmation may run straight away; a tab refreshed without
  // any live grants can still explicitly re-confirm what it actually sees.
  const parallel = authorizeBatchItems(granted, new Set([last]), 'window-B', observed)
  assert.equal(parallel.batches[0].items[19].confirmation, 'window-B')
  const refreshed = authorizeBatchItems(parallel, new Set([first]), 'manual', parallel)
  assert.equal(refreshed.batches[0].items[0].confirmation, 'manual')
})

test('a pause/enable cycle invalidates delayed clicks and pending draft sends without blocking fresh consent', async () => {
  const pending = await make(plan(20, false, true))
  const direct = await make(plan(20, false))
  const original = queue(pending)
  const enabled = { ...pauseBatchSubmissions(original), submissionPaused: false }
  const ids = new Set(pending.items.map(row => row.id))
  assert.throws(() => authorizeBatchItems(enabled, ids, 'stale', original), /暂停状态已改变/)
  assert.throws(() => appendBatch(enabled, direct, false, original), /暂停状态已改变/)
  assert.equal(appendBatch(enabled, await make(plan(1, false, true)), true, original).batches.length, 2)
  const confirmed = authorizeBatchItems(enabled, ids, 'fresh', enabled)
  assert.equal(authorizedQueueIds(confirmed, new Set(['fresh'])).size, 20)
})

test('parallel failures revoke the failing group only; a later page with a separate confirmation is isolated', async () => {
  const batch = await make(plan(20, false, true))
  const [first, sibling, separate] = [batch.items[0].id, batch.items[1].id, batch.items[19].id]
  const a = authorizeBatchItems(queue(batch), new Set([first, sibling]), 'group-A')
  const b = authorizeBatchItems(a, new Set([separate]), 'group-B')
  const preparing = advanceBatchSubmission(b, first, 'group-A', { status: 'preparing' })
  const sending = advanceBatchSubmission(preparing, first, 'group-A', { status: 'submitting' })
  const stopped = holdSerialAfter(sending, first)
  assert.equal(stopped.batches[0].items[1].confirmation, undefined)
  assert.equal(stopped.batches[0].items[19].confirmation, 'group-B')
  assert.equal(advanceBatchSubmission(stopped, sibling, 'group-A', { status: 'preparing' }), stopped)
  assert.notEqual(advanceBatchSubmission(stopped, separate, 'group-B', { status: 'preparing' }), stopped)
})
