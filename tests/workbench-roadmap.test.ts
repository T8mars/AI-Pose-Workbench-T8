import assert from 'node:assert/strict'
import test from 'node:test'
import { addHistoryRecord, retainHistoryRecord } from '../src/lib/historyRetention'
import { historyDraft, validateDraftImages, withEditorOptions } from '../src/lib/studioDraft'
import { projectPendingTasks } from '../src/lib/pendingTasks'
import { DEFAULT_API_CONFIG, mergeStoredConfig } from '../src/store/studioConfig'
import type { GenerationHistoryItem, GenerationSnapshot } from '../src/types/gallery'
import type { SeedanceBatch } from '../src/lib/seedanceBatch'

const config = structuredClone(DEFAULT_API_CONFIG)
config.providers.seedance.apiKey = 'unit-fixture-secret'
const { providers, ...settings } = config
const model = 'qwen-image-global-2.1'
const recipe = { portrait: null, costume: null, pose: null, extraImages: [] }
const snapshot: GenerationSnapshot = {
  recipe, prompt: '', settings: { ...settings, useProxy: false, sendStitchedSheet: true, seedanceParams: { [model]: { ratio: '3:4' } } },
  models: Object.fromEntries(Object.entries(providers).map(([id, option]) => [id, { model: option.model, customModel: option.customModel }])) as GenerationSnapshot['models'],
}
snapshot.models.seedance.model = model
const history = (index: number): GenerationHistoryItem => ({
  id: String(index), createdAt: index, provider: 'seedance', model, prompt: '', imageUrl: 'data:image/png;base64,eA==', recipeSummary: 'fixture',
})

test('restoring editor fields keeps provider connection configuration and allows an intentionally empty prompt', async () => {
  const item = { ...history(1), snapshot }
  const draft = historyDraft(item, config, true)
  assert.equal(draft.prompt, '')
  assert.equal(draft.options.sendStitchedSheet, true)
  assert.doesNotMatch(JSON.stringify(draft.options), /unit-fixture-secret/)
  const next = withEditorOptions(config, draft.options)
  assert.equal(next.providers.seedance.apiKey, config.providers.seedance.apiKey)
  assert.equal(next.providers.seedance.baseUrl, config.providers.seedance.baseUrl)
  assert.equal(next.useProxy, config.useProxy)
  assert.equal(next.seedanceParams[model]?.ratio, '3:4')
  assert.equal(next.providers.seedance.model, model)
  assert.equal(config.providers.seedance.model, providers.seedance.model)
  assert.throws(() => historyDraft(history(2), config, true), /没有完整/)
  await assert.rejects(validateDraftImages({ ...recipe, extraImages: [{ id: 'missing', name: 'missing', url: '/img/not-found.png' }] },
    async () => new Response(null, { status: 404 })), /找不到历史配方/)
})

test('restored provider keeps the saved proxy choice and Qwen edit settings after reload', () => {
  const provider = 'seedance'
  const current = { ...config, activeProvider: 'gpt' as const, useProxy: false }
  const recorded = structuredClone(snapshot)
  recorded.models[provider].model = 'qwen-image-3.0-global-i2i'
  recorded.settings.seedanceParams = {
    'qwen-image-3.0-global-i2i': { negativePrompt: '不要边框', seed: 174, ratio: '4:3' },
  }
  const editor = historyDraft({ ...history(1), snapshot: recorded }, current, true)
  const reopened = mergeStoredConfig(JSON.parse(JSON.stringify(withEditorOptions(current, editor.options))))
  assert.equal(reopened.activeProvider, provider)
  assert.equal(reopened.useProxy, false)
  assert.deepEqual(reopened.seedanceParams[recorded.models[provider].model], { ratio: '4:3', negativePrompt: '不要边框', seed: 174 })
})

test('the oldest retained item survives item 81 and refresh of the same result', () => {
  let rows: GenerationHistoryItem[] = []
  for (let i = 1; i <= 80; i++) rows = addHistoryRecord(rows, history(i))
  rows = retainHistoryRecord(rows, '1', true)
  rows = addHistoryRecord(rows, history(81))
  assert.equal(rows.length, 80)
  assert.equal(rows.find(i => i.id === '1')?.retained, true)
  assert.ok(!rows.some(i => i.id === '2'))
  assert.equal(addHistoryRecord(rows, history(1))[0].retained, true)
  for (let i = 3; i <= 11; i++) rows = retainHistoryRecord(rows, String(i), true)
  assert.throws(() => retainHistoryRecord(rows, '12', true), /最多保留 10/)
})

test('task list is a read-only projection, keeps unknown receipts and deduplicates only same-region known IDs', () => {
  const id = '123456'
  const batch: SeedanceBatch = { id: 'batch', snapshot, summary: 'fixture', paused: false, createdAt: 1, items: [
    { id: 'known', status: 'running', task: { provider: 'seedance', taskId: id, model, baseUrl: 'https://www.zzai.app', submittedAt: 1 } },
    { id: 'uncertain', status: 'unknown' }, { id: 'done', status: 'done' },
  ] }
  const legacy = { task: batch.items[0].task, summary: 'fixture', prompt: 'private prompt' }
  assert.deepEqual(projectPendingTasks([batch], true, legacy, false).map(r => r.phase), ['paused', 'unknown'])
  assert.equal(projectPendingTasks([batch], false, { ...legacy, task: undefined, unknown: true }, false).at(-1)?.phase, 'unknown')
  assert.doesNotMatch(JSON.stringify(projectPendingTasks([batch], false, legacy, false)), /private prompt|www\.zzai/)
})
