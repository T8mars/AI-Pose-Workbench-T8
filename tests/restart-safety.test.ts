import assert from 'node:assert/strict'
import test from 'node:test'
import { restartSnapshot } from '../src/lib/restartSafety'

const queue = (...items: unknown[]) => ({ batches: [{ items }] })

test('empty or known receipt queues can be restarted without submitting queued jobs', () => {
  assert.deepEqual(restartSnapshot(undefined, undefined), { state: 'ready', known: 0, queued: 0 })
  assert.deepEqual(restartSnapshot({ task: { taskId: 'fixture' }, paused: true }, queue(
    { status: 'queued' }, { status: 'running', task: { taskId: 'one' } }, { status: 'attention', task: { taskId: 'two' } },
    { status: 'done' }, { status: 'failed' },
  )), { state: 'ready', known: 3, queued: 1 })
  assert.deepEqual(restartSnapshot({ task: { promptId: 'legacy-prompt' } }, { items: [{ status: 'queued' }] }),
    { state: 'ready', known: 1, queued: 1 })
})

test('missing receipts, stale in-flight records and corrupt state prevent a restart', () => {
  assert.deepEqual(restartSnapshot({ unknown: true }, undefined), { state: 'unknown' })
  assert.deepEqual(restartSnapshot(undefined, queue({ status: 'unknown' })), { state: 'unknown' })
  assert.deepEqual(restartSnapshot(undefined, queue({ status: 'submitting' })), { state: 'unknown' })
  assert.deepEqual(restartSnapshot(undefined, queue({ status: 'running', task: { taskId: ' ' } })), { state: 'unavailable' })
  assert.deepEqual(restartSnapshot(undefined, { batches: false }), { state: 'unavailable' })
})
