import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_API_CONFIG, mergeStoredConfig, saveApiSettings } from '../src/store/studioConfig'

function fixture() {
  const values = new Map<string, string>()
  const storage = {
    setItem(key: string, value: string) { values.set(key, value) },
    getItem(key: string) { return values.get(key) ?? null },
  }
  return { storage, values, reload: () => mergeStoredConfig(JSON.parse(storage.getItem('pose_atlas_api_config_v3')!)) }
}

test('removed presets migrate to an editable model without changing the actual generation ID', () => {
  for (const id of ['gemini', 'gpt', 'qwen', 'doubao'] as const) {
    const input = structuredClone(DEFAULT_API_CONFIG)
    input.activeProvider = id
    input.providers[id].model = 'fixture-v0'
    const config = mergeStoredConfig(input)
    assert.equal(config.providers[id].model, 'custom')
    assert.equal(config.providers[id].customModel, 'fixture-v0')
    const { storage, reload } = fixture()
    assert.ok(saveApiSettings(config, undefined, storage).ok)
    assert.deepEqual(reload().providers[id], config.providers[id])
    assert.equal(input.providers[id].model, 'fixture-v0')
  }
})

test('an empty custom model cannot be confirmed; changing back to a preset keeps the prior custom choice', () => {
  const { storage, values, reload } = fixture()
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'gpt'
  const provider = config.providers.gpt
  provider.model = 'custom'
  provider.customModel = '   '
  assert.deepEqual(saveApiSettings(config, undefined, storage), { ok: false, issue: 'model' })
  assert.equal(values.size, 0)
  provider.customModel = 'fixture-model'
  provider.model = DEFAULT_API_CONFIG.providers.gpt.model
  assert.ok(saveApiSettings(config, undefined, storage).ok)
  assert.deepEqual(reload().providers.gpt, provider)
})

test('Save applies the exact local listener draft, preserving unrelated provider and workflow choices', () => {
  const { storage, reload } = fixture()
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'comfyui'
  config.providers.comfyui.baseUrl = '/comfy'
  for (const port of [1, 8304, 65535]) {
    const result = saveApiSettings(config, String(port), storage)
    assert.ok(result.ok)
    assert.equal(result.config.providers.comfyui.baseUrl, '/comfy/port/' + port)
    assert.equal(config.providers.comfyui.baseUrl, '/comfy')
    assert.deepEqual(reload().providers, result.config.providers)
    assert.equal(reload().comfyuiParams.workflowJson, config.comfyuiParams.workflowJson)
  }
})

test('invalid or cleared listener cannot silently save the previous port; explicit automatic mode still works', () => {
  const { storage, reload } = fixture()
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'comfyui'
  config.providers.comfyui.baseUrl = '/comfy/port/8304'
  assert.ok(saveApiSettings(config, '8304', storage).ok)
  for (const bad of ['', '65536', '123abc', '-280', '0', '08', '8.5']) {
    assert.deepEqual(saveApiSettings(config, bad, storage), { ok: false, issue: 'port' })
    assert.equal(reload().providers.comfyui.baseUrl, '/comfy/port/8304')
  }
  config.providers.comfyui.baseUrl = '/comfy'
  assert.ok(saveApiSettings(config, '', storage).ok)
  assert.equal(reload().providers.comfyui.baseUrl, '/comfy')
})

test('restore unsupported image mode and fixed PixAI endpoint without breaking malformed legacy fields', () => {
  const config = mergeStoredConfig({
    imagePassMode: 'retired',
    providers: { pixai: { baseUrl: 'https://retired.invalid', apiKey: 42 }, comfyui: { baseUrl: null } },
  })
  assert.equal(config.imagePassMode, 'url')
  assert.equal(config.providers.pixai.baseUrl, DEFAULT_API_CONFIG.providers.pixai.baseUrl)
  assert.equal(config.providers.pixai.apiKey, '')
  assert.equal(typeof config.providers.comfyui.baseUrl, 'string')
  assert.equal(mergeStoredConfig({ imagePassMode: 'base64' }).imagePassMode, 'base64')
})

test('reject malformed addresses without overwriting a working gateway', () => {
  const { storage, reload } = fixture()
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'gpt'
  config.providers.gpt.baseUrl = '/gateway/v1'
  assert.ok(saveApiSettings(config, undefined, storage).ok)
  for (const bad of ['not a URL', '//elsewhere.invalid', 'ftp://fixture.invalid', 'http://localhost:65536', 'https://fixture.invalid/v1?q=1']) {
    config.providers.gpt.baseUrl = bad
    assert.deepEqual(saveApiSettings(config, undefined, storage), { ok: false, issue: 'address' })
    assert.equal(reload().providers.gpt.baseUrl, '/gateway/v1')
  }
})

test('blocked, full or mismatched storage never reports success and does not expose exception text', () => {
  const fail = () => { throw new Error('untrusted browser message') }
  const { storage } = fixture()
  for (const target of [{ ...storage, setItem: fail }, { ...storage, getItem: fail }, { ...storage, getItem: () => 'stale' }]) {
    assert.deepEqual(saveApiSettings(DEFAULT_API_CONFIG, undefined, target), { ok: false, issue: 'storage' })
  }
})
