import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextBatchJob, requeueRunningHubCapacity, type BatchItem, type SeedanceBatch, type SeedanceQueue } from '../src/lib/seedanceBatch'
import { batchFailureGuidance } from '../src/lib/generationFailure'

test('RunningHub 421 goes back to an unconfirmed local queue only, preserving paused mode and other jobs', () => {
  const failed: BatchItem = { id: 'limited', status: 'failed', failure: 'rejected', runningHubRejection: { http: 200, code: 421 } }
  const unknown: BatchItem = { id: 'unknown', status: 'unknown' }
  const batch = { snapshot: { settings: { activeProvider: 'runninghub-global' } }, items: [failed, unknown] } as unknown as SeedanceBatch
  const queue: SeedanceQueue = { batches: [batch], paused: true, submissionPaused: true }
  const next = requeueRunningHubCapacity(queue, 'limited')
  assert.match(batchFailureGuidance(failed)!, /未接单/)
  assert.equal(next.batches[0].items[0].status, 'queued')
  assert.equal(next.batches[0].items[0].confirmation, undefined)
  assert.equal(next.batches[0].items[1], unknown)
  assert.equal(next.submissionPaused, true)
  assert.equal(next.paused, true)
  assert.equal(nextBatchJob(next.batches[0].items, new Set(), new Set(), new Set(), new Set()), undefined)
  assert.equal(requeueRunningHubCapacity(queue, 'unknown'), queue)
})
