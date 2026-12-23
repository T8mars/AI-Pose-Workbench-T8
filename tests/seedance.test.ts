import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ReferenceUploadAccessError } from '../src/lib/generationFailure'
import { handleProxy } from '../functions/api/proxy'
import { PROVIDER_ORDER } from '../src/services/aiGenerator'
import { generateWithSeedance, prepareSeedanceGeneration, resumeSeedanceTask, SeedanceUnknownError, seedanceReferences } from '../src/services/seedance'
import { LEGACY_SEEDANCE_BASE_URL, SEEDANCE_BASE_URL } from '../src/lib/seedanceEndpoints'
import { nextBatchJob, restoreBatch, seedanceQueue, type BatchItem, type SeedanceBatch } from '../src/lib/seedanceBatch'
import { DEFAULT_SEEDANCE_MODEL, SEEDANCE_MODELS, seedanceModel, seedancePayload } from '../src/services/seedanceModels'
import { DEFAULT_API_CONFIG, mergeStoredConfig } from '../src/store/studioConfig'
import type { RecipeState } from '../src/types/gallery'

const reference = 'https://images.example/reference.png'
const image = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const prompt = 'Change the circle to orange.'

test('Seedance is first and is the fresh or unconfigured legacy default', () => {
  assert.equal(PROVIDER_ORDER[0], 'seedance')
  assert.equal(DEFAULT_API_CONFIG.providers.seedance.model, 'dola-seedream-5.5-i2i')
  assert.equal(DEFAULT_API_CONFIG.providers.seedance.baseUrl, 'https://www.zzai.app')
  assert.equal(mergeStoredConfig({ providers: { seedance: { baseUrl: LEGACY_SEEDANCE_BASE_URL, apiKey: 'test-only' } } }).providers.seedance.baseUrl, SEEDANCE_BASE_URL)
  assert.equal(SEEDANCE_MODELS.length, 13)
  assert.ok(seedanceModel('minimax-h3-image'))
  assert.equal(seedanceModel('minimax-h3-imagem'), undefined)
  assert.equal(mergeStoredConfig(null).activeProvider, 'seedance')
  assert.equal(mergeStoredConfig({ activeProvider: 'gemini' }).activeProvider, 'seedance')
  assert.equal(mergeStoredConfig({ activeProvider: 'gemini', providers: { gemini: { apiKey: 'configured' } } }).activeProvider, 'gemini')
  assert.equal(mergeStoredConfig({ activeProvider: 'qwen' }).activeProvider, 'qwen')
})

test('Seedance request fields follow each model family and single-image output', () => {
  for (const model of SEEDANCE_MODELS) {
    const payload = seedancePayload(model, prompt, [reference])
    assert.equal(payload.model, model.value)
    assert.equal(payload.n, 1)
    assert.deepEqual(payload.images, [reference])
    assert.ok(!('apiKey' in payload))
  }
  assert.equal(seedanceModel('zhenzhen-image-gk-v2'), undefined)
  assert.deepEqual(seedancePayload(DEFAULT_SEEDANCE_MODEL, prompt, [reference], {
    resolution: 'custom', width: 1024, height: 1024, format: 'jpeg', background: 'transparent',
  }).metadata, { width: 1024, height: 1024, output_format: 'png', background: 'transparent' })
  assert.throws(() => seedancePayload(DEFAULT_SEEDANCE_MODEL, prompt, []), /参考图/)

  const g26 = seedancePayload(seedanceModel('zhenzhen-image-g-v2.6-lowprice')!, prompt, [], {
    resolution: '2k', ratio: '3:4', quality: 'high', format: 'webp',
  })
  assert.deepEqual(g26, { model: 'zhenzhen-image-g-v2.6-lowprice', prompt, n: 1, size: '3:4', resolution: '2k', quality: 'high', output_format: 'webp' })
  const g25 = seedancePayload(seedanceModel('zhenzhen-image-g-v2.5-lowprice')!, prompt, [reference], {
    quality: 'high', format: 'webp',
  })
  assert.ok(!('quality' in g25) && !('output_format' in g25))
  const banana = seedancePayload(seedanceModel('zhenzhen-image-nb-pro')!, prompt, [reference], { resolution: '4k', ratio: '1:4', format: 'png' })
  assert.equal(banana.size, 'auto')
  assert.deepEqual(banana.metadata, { resolution: '4k' })

  const qwen = seedanceModel('qwen-image-3.0-global-i2i')!
  assert.throws(() => seedancePayload(qwen, prompt, Array(4).fill(reference)), /参考图/)
  const qwenBody = seedancePayload(qwen, prompt, [reference], {
    resolution: 'custom', size: '1024*1024', seed: 0, promptExtend: true, promptExtendMode: 'direct', negativePrompt: 'blur',
  })
  assert.equal(qwenBody.size, '1024*1024')
  assert.equal(qwenBody.negative_prompt, 'blur')
  assert.equal(qwenBody.prompt_extend, true)
  assert.deepEqual(qwenBody.metadata, { seed: 0, prompt_extend_mode: 'direct' })
})

test('GK edits and MAI Flash have distinct reference and payload contracts', () => {
  const advanced = { resolution: '2k', ratio: '9:20', quality: 'high' as const }
  const gk2 = seedanceModel('zhenzhen-image-gk-v2-edit')!
  assert.deepEqual(seedancePayload(gk2, prompt, [reference], advanced), {
    model: gk2.value, prompt, n: 1, images: [reference], resolution: '2k', aspect_ratio: '9:20',
  })
  assert.throws(() => seedancePayload(gk2, prompt, Array(4).fill(reference)), /参考图/)
  const gk15 = seedanceModel('zhenzhen-image-gk-v15-edit')!
  assert.deepEqual(seedancePayload(gk15, prompt, [reference]), { model: gk15.value, prompt, n: 1, images: [reference], size: '1:1' })
  const fiveReferences = Array.from({ length: 5 }, (_, index) => `${reference}?image=${index + 1}`)
  assert.deepEqual(seedancePayload(gk15, prompt, fiveReferences, { ratio: '16:9' }), {
    model: gk15.value, prompt, n: 1, images: fiveReferences, size: '16:9',
  })
  assert.throws(() => seedancePayload(gk15, prompt, []), /参考图/)
  assert.throws(() => seedancePayload(gk15, prompt, [...fiveReferences, reference]), /参考图/)
  const mai = seedanceModel('mai-image-2-7-flash')!
  assert.deepEqual(seedancePayload(mai, prompt, [reference], { resolution: '2k', ratio: '16:9', background: 'opaque' }), {
    model: mai.value, prompt, n: 1, images: [reference], background: 'opaque',
  })
  assert.deepEqual(seedancePayload(mai, prompt, [], { resolution: 'custom', width: 2048, height: 1152 }), {
    model: mai.value, prompt, n: 1, width: 2048, height: 1152,
  })
  assert.throws(() => seedancePayload(mai, prompt, [], { resolution: 'custom', width: 2048, height: 512 }), /精确尺寸/)
})

test('Seedance keeps reference order and uploads local files before one attempted submission', async (t) => {
  const recipe = {
    portrait: { 原图: 'img/portrait.webp' },
    costume: { 原图: 'img/outfit.webp', 预览图: reference },
    pose: { 原图: 'img/front.png', useDepth: true },
    extraImages: [{ id: 'extra', name: 'Extra', url: 'https://images.example/extra.webp' }],
  } as RecipeState
  assert.deepEqual(seedanceReferences(recipe).map(({ source }) => source), [
    'img/portrait.webp', reference, 'img/depth/front.webp', 'https://images.example/extra.webp',
  ])

  let uploaded = 0
  let submissions = 0
  const events: string[] = []
  const fetchMock = async (url: string, init?: RequestInit) => {
    if (url !== '/api/proxy') return new Response(image)
    const target = new Headers(init?.headers).get('x-target-url')
    if (target?.endsWith('/v1/files/upload')) {
      assert.ok(init?.body instanceof FormData)
      assert.ok(init.body.get('file') instanceof Blob)
      return Response.json({ url: `https://images.example/upload/${++uploaded}` })
    }
    assert.equal(target, SEEDANCE_BASE_URL + '/v1/image/generations')
    assert.deepEqual(JSON.parse(String(init?.body)).images, [
      'https://images.example/upload/1', reference, 'https://images.example/upload/2', 'https://images.example/extra.webp',
    ])
    submissions++
    events.push('submit')
    throw new Error('Connection lost after sending')
  }
  t.mock.method(globalThis, 'fetch', fetchMock)
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.providers.seedance.apiKey = 'test-only'
  await assert.rejects(generateWithSeedance({ recipe, config, prompt, onSubmitting: async () => { events.push('persist') } }), SeedanceUnknownError)
  assert.equal(submissions, 1)
  assert.deepEqual(events, ['persist', 'submit'])
})

test('Seedance proxy scopes API paths, preserves task IDs, and strips auth for result media', async (t) => {
  let sentHeaders: Headers | undefined
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    sentHeaders = new Headers(init?.headers)
    return new Response(image, { headers: { 'content-type': 'image/png', 'x-task-id': 'task-example' } })
  })
  const proxy = (target: string, method = 'GET') => handleProxy({ request: new Request('http://local/api/proxy', {
    method, headers: { authorization: 'Bearer test-only', 'x-target-url': target },
  }) })
  assert.equal((await proxy('https://api.seedance.nz/v1/models')).status, 403)
  assert.equal((await proxy(SEEDANCE_BASE_URL + '/v1/models')).status, 403)
  assert.equal((await proxy('https://untrusted.example/result.png')).status, 403)
  assert.equal((await proxy('https://media.seedance.nz/result.png', 'POST')).status, 405)
  assert.equal((await proxy(SEEDANCE_BASE_URL + '/v1/image/generations', 'POST')).headers.get('x-task-id'), 'task-example')
  assert.equal((await proxy(LEGACY_SEEDANCE_BASE_URL + '/v1/image/generations/task-example')).status, 200)
  assert.equal(sentHeaders?.get('authorization'), 'Bearer test-only')
  assert.equal(sentHeaders?.get('user-agent'), 'AI-Pose-Gallery/2.0')
  const media = await proxy('https://media.seedance.nz/result.png')
  assert.equal(media.status, 200)
  assert.equal(sentHeaders?.get('authorization'), null)
  assert.deepEqual(new Uint8Array(await media.arrayBuffer()), image)
})

test('interrupted local reference read is retried once before uploading, without creating a generation', async (t) => {
  let reads = 0
  let uploads = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/img/portrait.webp') {
      if (++reads === 1) throw new TypeError('Failed to fetch')
      assert.equal(init?.cache, 'reload')
      return new Response(image)
    }
    assert.equal(url, '/api/proxy')
    assert.equal(new Headers(init?.headers).get('x-target-url'), SEEDANCE_BASE_URL + '/v1/files/upload')
    uploads++
    return Response.json({ url: reference })
  })
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.providers.seedance.apiKey = 'test-only'
  const recipe = { portrait: { 原图: 'img/portrait.webp' }, costume: null, pose: null } as RecipeState
  const prepared = await prepareSeedanceGeneration({ recipe, config, prompt })
  assert.deepEqual(prepared.payload.images, [reference])
  assert.equal(reads, 2)
  assert.equal(uploads, 1)
})

test('missing original and stale upload proxy fail at different stages without submitting', async (t) => {
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.providers.seedance.apiKey = 'test-only'
  const recipe = { portrait: { 原图: 'img/portrait.webp' }, costume: null, pose: null } as RecipeState
  let broken: Response | Error | undefined = new Response('', { status: 404 })
  let proxy: Response | Error = Response.json({ error: { message: 'Target origin not allowed' } }, { status: 403 })
  let uploads = 0
  let submits = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/img/portrait.webp') {
      if (broken instanceof Error) throw broken
      return broken ?? new Response(image)
    }
    assert.equal(new Headers(init?.headers).get('x-target-url'), SEEDANCE_BASE_URL + '/v1/files/upload')
    uploads++
    if (proxy instanceof Error) throw proxy
    return proxy
  })
  const start = () => generateWithSeedance({ recipe, config, prompt, onSubmitting: async () => { submits++ } })
  await assert.rejects(start(), /人像处理失败：找不到参考图原文件/)
  assert.equal(uploads, 0)
  broken = new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(start(), /参考图地址返回了网页/)
  assert.equal(uploads, 0)
  broken = undefined
  await assert.rejects(start(), /上传代理未启用 www.zzai.app/)
  proxy = new TypeError('Failed to fetch')
  await assert.rejects(start(), /参考图已读取，但连接上传代理失败/)
  proxy = Response.json({ detail: 'invalid or disabled API token' }, { status: 401 })
  await assert.rejects(start(), error => error instanceof ReferenceUploadAccessError &&
    error.status === 401 && /参考图上传失败.*HTTP 401.*invalid or disabled API token/.test(error.message))
  proxy = Response.json({ detail: 'forbidden' }, { status: 403 })
  await assert.rejects(start(), error => error instanceof ReferenceUploadAccessError && error.status === 403)
  assert.equal(uploads, 4)
  assert.equal(submits, 0)
})

test('known legacy task queries the original host, never submits', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(init.method, undefined)
    assert.equal(new Headers(init.headers).get('x-target-url'), LEGACY_SEEDANCE_BASE_URL + '/v1/image/generations/task-example')
    return Response.json({ data: { status: 'FAILURE' } })
  })
  await assert.rejects(resumeSeedanceTask({ apiKey: 'test-only', task: {
    provider: 'seedance', taskId: 'task-example', baseUrl: LEGACY_SEEDANCE_BASE_URL,
    model: DEFAULT_SEEDANCE_MODEL.value, submittedAt: Date.now(),
  } }), /失败/)
})

test('batch can submit alongside more than three active jobs without replaying unknown or ineligible jobs', () => {
  const jobs: BatchItem[] = [
    { id: '1', status: 'unknown' }, { id: '2', status: 'attention' },
    { id: '3', status: 'submitting' }, { id: '4', status: 'queued' }, { id: '5', status: 'queued' },
  ]
  const active = new Set(['3', 'other-a', 'other-b', 'other-c'])
  const eligible = new Set(['1', '2', '4'])
  assert.equal(nextBatchJob(jobs, active, new Set(), eligible, new Set())?.id, '4')
  active.add('4')
  assert.equal(nextBatchJob(jobs, active, new Set(), eligible, new Set()), undefined)
  const restored = restoreBatch({ items: [{ id: '1', status: 'submitting' }, { id: '2', status: 'queued' }] } as SeedanceBatch)!
  assert.deepEqual(restored.items.map((item) => item.status), ['unknown', 'queued'])
})

test('single-batch records migrate without changing their task IDs or pause state', () => {
  const task = { provider: 'seedance', taskId: 'original-task', baseUrl: SEEDANCE_BASE_URL,
    model: DEFAULT_SEEDANCE_MODEL.value, submittedAt: 1 } as const
  const legacy = { id: 'original-batch', paused: true, items: [{ id: 'row', status: 'submitting', task }] } as SeedanceBatch
  const queue = seedanceQueue(legacy)
  assert.equal(queue.batches[0], legacy)
  assert.equal(queue.paused, true)
  assert.equal(restoreBatch(queue.batches[0])?.items[0].status, 'running')
  assert.equal(restoreBatch(queue.batches[0])?.items[0].task?.taskId, 'original-task')
})
