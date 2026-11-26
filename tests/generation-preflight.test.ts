import assert from 'node:assert/strict'
import test from 'node:test'
import { generationPreflight } from '../src/lib/generationPreflight'
import { batchFailureGuidance } from '../src/lib/generationFailure'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'

const empty = { portrait: null, costume: null, pose: null }
const withImage = { ...empty, extraImages: [{ id: 'one', name: 'ref', url: 'fixture.png' }] }

test('RunningHub preflight needs the active region key, never uses a stitched reference or guesses provider ratio', () => {
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'runninghub-global'
  config.sendStitchedSheet = true
  config.providers['runninghub-cn'].apiKey = 'fixture-only'
  const missingKey = generationPreflight(config, withImage, 'prompt', 4)
  assert.match(missingKey.issue || '', /当前渠道的 API Key/)
  config.providers['runninghub-global'].apiKey = 'fixture-global'
  assert.match(generationPreflight(config, empty, '', 4).issue || '', /至少一张参考图/)
  const ready = generationPreflight(config, withImage, 'prompt', 4)
  assert.deepEqual({ ...ready, model: undefined }, { model: undefined, references: 1, submissions: 4, size: '由应用决定', issue: undefined })
  assert.doesNotMatch(JSON.stringify(ready), /fixture|prompt/)
})

test('Seedance preflight counts a stitched input and validates ratio and custom dimensions before enqueueing', () => {
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'seedance'
  const model = 'qwen-image-3.0-global-i2i'
  config.providers.seedance = { ...config.providers.seedance, apiKey: 'fixture', model }
  config.sendStitchedSheet = true
  config.seedanceParams[model] = { ratio: '1:1' }
  const ready = generationPreflight(config, withImage, 'prompt', 2)
  assert.deepEqual(ready, { model, references: 2, submissions: 2, size: '1:1', issue: undefined })
  config.seedanceParams[model] = { ratio: '100:1' }
  assert.match(generationPreflight(config, withImage, 'prompt', 2).issue || '', /不支持.*比例/)
  config.seedanceParams[model] = { resolution: 'custom', size: 'bad-custom-value' }
  assert.match(generationPreflight(config, withImage, 'prompt', 2).issue || '', /宽\*高/)
  assert.doesNotMatch(generationPreflight(config, withImage, 'prompt', 2).issue || '', /bad-custom-value/)
})

test('batch guidance never displays old remote errors, and distinguishes no-receipt, download and terminal errors', () => {
  const raw = { id: 'fixture-task', error: 'Bearer suspicious-value\nprivate user prompt' }
  assert.match(batchFailureGuidance({ ...raw, status: 'unknown' }) || '', /不要重发/)
  assert.match(batchFailureGuidance({ ...raw, status: 'attention', failure: 'download' }) || '', /下载.*原编号/)
  assert.match(batchFailureGuidance({ ...raw, status: 'failed', failure: 'remote' }) || '', /提交新任务/)
  assert.doesNotMatch(batchFailureGuidance({ ...raw, status: 'failed' }) || '', /Bearer|prompt/)
})
