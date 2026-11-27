import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RunningHubRejectedError, submitRunningHubGeneration, type PreparedRunningHubGeneration } from '../src/services/runningHub'
import { runningHubRejectionHint, runningHubSubmitDiagnostic } from '../src/lib/generationFailure'
const job: PreparedRunningHubGeneration = {
  provider: 'runninghub-global', payload: { webappId: '2103915003115216897', nodeInfoList: [] },
}

test('submit rejection exposes only HTTP and RunningHub code to persisted diagnostic', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: '416', msg: 'fixture-secret content' }))
  await assert.rejects(submitRunningHubGeneration(job, 'fixture-secret'), (error: unknown) => {
    assert.ok(error instanceof RunningHubRejectedError)
    assert.deepEqual(error.diagnostic, { http: 200, code: 416 })
    assert.match(runningHubRejectionHint(error.diagnostic!) ?? '', /额度不足/)
    assert.doesNotMatch(JSON.stringify(error.diagnostic), /fixture-secret/)
    return true
  })
  assert.deepEqual(runningHubSubmitDiagnostic(422, 'malformed credential-like response'), { http: 422, code: undefined })
})

test('RunningHub 813 queued with a receipt is accepted; with no receipt is unknown and not a retryable rejection', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 813, data: { taskId: '1133557799' } }))
  assert.equal((await submitRunningHubGeneration(job, 'fixture')).taskId, '1133557799')
  provider.mock.mockImplementation(async () => Response.json({ code: 813 }))
  await assert.rejects(submitRunningHubGeneration(job, 'fixture'), (error: unknown) =>
    error instanceof Error && !(error instanceof RunningHubRejectedError) && /提交结果未知/.test(error.message))
})
