import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { captureNamedDraft, editNamedDrafts, NAMED_DRAFT_LIMIT, normalizeDraftName, prepareNamedDraft, type NamedDraft } from '../src/lib/namedDrafts'
import { withEditorOptions } from '../src/lib/studioDraft'
import { batchArchiveSelection, buildBatchArchive } from '../src/lib/batchArchive'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { GenerationHistoryItem } from '../src/types/gallery'

const blank = { portrait: null, costume: null, pose: null }
const now = () => structuredClone(DEFAULT_API_CONFIG)

test('local drafts keep editor state and reference choices, but have no connection settings', async () => {
  const config = now()
  config.activeProvider = 'gpt'
  config.providers.gpt.apiKey = 'test-private-key'
  config.providers.gpt.baseUrl = 'https://secret-connection.invalid'
  config.gptParams.size = '1536x1024'
  Object.assign(config.gptParams, { apiKey: 'test-private-key', endpointOverride: 'https://secret-connection.invalid' })
  const captured = await captureNamedDraft(blank, '', config)
  assert.equal(captured.prompt, '')
  assert.doesNotMatch(JSON.stringify(captured), /test-private-key|secret-connection|workflowJson/)
  const saved = editNamedDrafts(undefined, { action: 'save', id: 'a', updatedAt: 1, name: '  Ａ  草稿  ', draft: captured })
  assert.equal(saved[0].name, 'A 草稿')
  assert.equal(normalizeDraftName('  A\t草稿 '), 'A 草稿')
  assert.throws(() => editNamedDrafts(saved, { action: 'save', id: 'b', updatedAt: 2, name: 'a 草稿', draft: captured }), /同名/)
  assert.throws(() => editNamedDrafts(saved, { action: 'remove', id: 'a', replaceRevision: 0 }), /其他页面/)
  config.gptParams.size = 'auto'
  config.providers.gpt.apiKey = 'different-new-key'
  const restored = withEditorOptions(config, prepareNamedDraft(saved[0], config, true).options)
  assert.equal(restored.gptParams.size, '1536x1024')
  assert.equal(restored.providers.gpt.apiKey, 'different-new-key')
  assert.equal(restored.providers.gpt.baseUrl, 'https://secret-connection.invalid')
  assert.equal(restored.imagePassMode, config.imagePassMode)
  assert.deepEqual(restored.seedanceParams, config.seedanceParams)
  const updated = editNamedDrafts(saved, { action: 'save', id: 'a', updatedAt: 2, name: 'A 草稿', draft: { ...captured, prompt: null }, replaceRevision: 1 })
  assert.equal(updated[0].revision, 2)
  assert.equal(updated[0].draft.prompt, null)
  assert.deepEqual(editNamedDrafts(updated, { action: 'remove', id: 'a', replaceRevision: 2 }), [])
})

test('named draft limits reject overflow and unsafe or unavailable references are not silently substituted', async () => {
  const config = now()
  const draft = await captureNamedDraft(blank, 'saved', config)
  let rows: NamedDraft[] = []
  for (let i = 0; i < NAMED_DRAFT_LIMIT; ++i) rows = editNamedDrafts(rows, { action: 'save', id: String(i), updatedAt: i, name: '草稿 ' + i, draft })
  assert.throws(() => editNamedDrafts(rows, { action: 'save', id: 'new', updatedAt: 1, name: '超出', draft }), /草稿架已满/)
  assert.throws(() => editNamedDrafts([], { action: 'save', id: 'too-large', updatedAt: 1, name: '超出', draft: {
    ...draft, recipe: { ...blank, extraImages: [{ id: 'big', name: 'big', url: 'data:image/png;base64,' + 'A'.repeat(20 * 1024 * 1024) }] },
  } }), /占用过大/)
  const gone = structuredClone(rows[0])
  const active = gone.draft.options.activeProvider
  gone.draft.options.models[active] = { model: 'retired-fixture', customModel: '' }
  assert.throws(() => prepareNamedDraft(gone, config, true), /不再匹配/)
  const hidden = structuredClone(rows[0])
  hidden.draft.recipe.costume = { id: 'hidden', 分类: '性感穿搭', 服装名称: 'Fixture', 标签: [], 关键词: '', 缩略图: '', 预览图: '', 原图: '', 检索: '' }
  assert.throws(() => prepareNamedDraft(hidden, config, true), /安全模式/)
})

test('retained-only ZIP selects only live retained batch results and preserves original bytes and position', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/X2sAAAAASUVORK5CYII='
  const make = (id: string, retained?: boolean): GenerationHistoryItem => ({
    id, retained, imageUrl: png, model: 'fixture', provider: 'seedance', createdAt: 0, prompt: 'omitted', recipeSummary: 'omitted',
  })
  const results = [make('a'), undefined, make('c', true), make('d', true)]
  assert.deepEqual(batchArchiveSelection(results).map(row => row.position), [1, 3, 4])
  const archive = unzipSync(await buildBatchArchive(batchArchiveSelection(results, true)))
  assert.deepEqual(Object.keys(archive), ['zzai-03.png', 'zzai-04.png'])
  assert.deepEqual(Buffer.from(archive['zzai-03.png']), Buffer.from(png.split(',')[1], 'base64'))
})
