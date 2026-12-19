import assert from 'node:assert/strict'
import test from 'node:test'
import {
  captureNamedDraft, editNamedDrafts, normalizeDraftName, prepareNamedDraft, reviewedDraft, sameDraftName,
} from '../src/lib/namedDrafts'
import { withEditorOptions } from '../src/lib/studioDraft'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'

const blank = { portrait: null, costume: null, pose: null }
async function fixture() {
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'gpt'
  config.providers.gpt.model = 'custom'
  config.providers.gpt.customModel = 'fixture-model'
  const draft = await captureNamedDraft(blank, 'alpha', config)
  const [row] = editNamedDrafts([], { action: 'save', name: '图 Ａ', id: 'one', draft, updatedAt: 42 })
  return { config, row }
}

test('invisible-only names are rejected without breaking joined emoji or genuine names', async () => {
  const { row } = await fixture()
  for (const name of ['\u200b', '\u200d', '\u2060\ufeff', '\u200b\u202e\u200f', '\t \n']) {
    assert.equal(normalizeDraftName(name), '')
    assert.throws(() => editNamedDrafts([], { action: 'save', ...row, name }), /草稿名称须为/)
  }
  assert.equal(normalizeDraftName('  👩‍🎨  海边 '), '👩‍🎨 海边')
  assert.equal(sameDraftName('图 \u200bＡ', '图   a'), true)
  assert.throws(() => editNamedDrafts([row], { action: 'save', ...row, id: 'two', name: '图 \u200bＡ' }), /已有同名/)
})

test('reimporting another draft with the same ID, version, size, name and timestamp invalidates old confirmation', async () => {
  const { row } = await fixture()
  const [replacement] = editNamedDrafts([], { action: 'save', ...row, draft: { ...row.draft, prompt: 'bravo' } })
  assert.equal(replacement.bytes, row.bytes)
  assert.equal(replacement.revision, row.revision)
  assert.throws(() => reviewedDraft([replacement], row), /其他页面/)
  assert.throws(() => reviewedDraft([], row), /其他页面/)
  assert.equal(reviewedDraft([replacement], structuredClone(replacement)), replacement)
})

test('missing or empty model selection cannot silently use the current model or erase the editor', async () => {
  const { config, row } = await fixture()
  const previous = structuredClone(config)
  for (const choice of [undefined, { model: 'custom', customModel: ' ' }, { model: '', customModel: 'other' }]) {
    row.draft.options.models.gpt = choice
    assert.throws(() => prepareNamedDraft(row, config, true), /不再匹配/)
  }
  row.draft.options.activeProvider = 'pixai'
  row.draft.options.models.pixai = { model: 'retired', customModel: '' }
  assert.throws(() => prepareNamedDraft(row, config, true), /不再匹配/)
  assert.deepEqual(config, previous)
})

test('legacy multi-provider drafts restore only the previewed provider and keep unrelated settings', async () => {
  const { config, row } = await fixture()
  const { options } = row.draft
  options.oneProvider = false
  options.models.gemini = { model: 'custom', customModel: 'legacy' }
  options.parameters!.gemini = { ...config.geminiParams, aspectRatio: '1:1' }
  const seedance = config.providers.seedance.model
  config.seedanceParams[seedance] = { seed: 35 }
  options.seedance[seedance] = { seed: 81 }
  config.providers.gpt.customModel = 'other-model'
  const restored = withEditorOptions(config, prepareNamedDraft(row, config, true).options)
  assert.equal(restored.providers.gpt.customModel, 'fixture-model')
  assert.deepEqual(restored.providers.gemini, config.providers.gemini)
  assert.deepEqual(restored.geminiParams, config.geminiParams)
  assert.deepEqual(restored.seedanceParams, config.seedanceParams)
  assert.equal(options.models.gemini.customModel, 'legacy')
})

test('restoring automatic, empty and multiline prompts keeps their distinct editor meanings', async () => {
  const { config, row } = await fixture()
  for (const prompt of [null, '', 'line 1\nline 2\nline 3\nlast line']) {
    row.draft.prompt = prompt
    assert.equal(prepareNamedDraft(row, config, true).prompt, prompt)
  }
})
