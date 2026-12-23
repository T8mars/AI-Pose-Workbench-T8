import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleProxy } from '../functions/api/proxy'
import { RH_INFO, RH_QUERY, RH_RUN, RH_UPLOAD, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME } from '../src/lib/runningHubEndpoints'
import { ReferenceUploadAccessError } from '../src/lib/generationFailure'
import { generateCharacterImage } from '../src/services/aiGenerator'
import { generateWithRunningHub, runningHubInputFields, type RunningHubTaskHandle } from '../src/services/runningHub'
import { DEFAULT_API_CONFIG, mergeStoredConfig } from '../src/store/studioConfig'

const cn = RUNNINGHUB_APPS['runninghub-cn']
const intl = RUNNINGHUB_APPS['runninghub-global']
const demoPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64')
const source = 'data:image/png;base64,' + demoPNG.toString('base64')
const imageUrl = 'https://rh-images.xiaoyaoyou.com/images/output/P080.png'
const taskId = '2103915003115216898'
const recipe = { portrait: null, costume: null, pose: null, extraImages: [{ id: '1', name: 'fixture', url: source }] }
const nodeInfoList = [
  { nodeId: '37', fieldName: 'image', fieldType: 'IMAGE', fieldValue: 'example.png' },
  { nodeId: 52, fieldName: 'text', fieldType: 'STRING', description: '编辑提示词' },
  { nodeId: '55', fieldName: 'negative_prompt', fieldType: 'STRING', description: '负面提示词' },
  { nodeId: '62', fieldName: 'steps', fieldType: 'INT', fieldValue: 12 },
]
const json = (value: unknown, status = 200) => Response.json(value, { status })
const png = () => new Response(new Uint8Array(demoPNG), { headers: { 'Content-Type': 'image/png' } })

test('old settings get two separate empty RunningHub credential slots; origins and App IDs cannot migrate across regions', () => {
  const old = structuredClone(DEFAULT_API_CONFIG)
  const { 'runninghub-cn': _cn, 'runninghub-global': _global, ...withoutRunningHub } = old.providers
  assert.equal(mergeStoredConfig({ ...old, providers: withoutRunningHub }).providers['runninghub-cn'].apiKey, '')
  assert.equal(mergeStoredConfig({ ...old, providers: withoutRunningHub }).providers['runninghub-global'].apiKey, '')
  const settings = mergeStoredConfig({
    activeProvider: 'runninghub-global', useProxy: false, providers: {
      'runninghub-cn': { baseUrl: intl.origin, apiKey: 'mock-cn', model: intl.appId },
      'runninghub-global': { baseUrl: cn.origin, apiKey: 'mock-global', model: cn.appId },
    },
  })
  assert.equal(settings.activeProvider, 'runninghub-global')
  assert.equal(settings.useProxy, true)
  assert.deepEqual(settings.providers['runninghub-cn'], { baseUrl: cn.origin, apiKey: 'mock-cn', model: cn.appId, customModel: '' })
  assert.deepEqual(settings.providers['runninghub-global'], { baseUrl: intl.origin, apiKey: 'mock-global', model: intl.appId, customModel: '' })
})

test('selects the input fields discovered on the actual app without sending defaults or silently dropping extra references', () => {
  const fields = runningHubInputFields(nodeInfoList, 1)
  assert.deepEqual(fields.images.map((image) => image.nodeId), ['37'])
  assert.equal(fields.prompt.nodeId, '52')
  assert.throws(() => runningHubInputFields(nodeInfoList, 2), /最多接收 1/)
  assert.throws(() => runningHubInputFields(nodeInfoList.filter((node) => node.nodeId !== 52), 1), /未返回可识别/)
})

for (const provider of ['runninghub-cn', 'runninghub-global'] as const) {
  test(provider + ': downloads only after a region-bound upload, single paid submission and a status poll', async (t) => {
    const app = RUNNINGHUB_APPS[provider]
    const key = 'test-' + provider
    const dispatched: string[] = []
    const submitted: RunningHubTaskHandle[] = []
    let preparing = 0
    const savedReader = globalThis.FileReader
    class Reader {
      onload?: () => void
      result = ''
      async readAsDataURL(blob: Blob) {
        this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
        this.onload?.()
      }
    }
    Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader })
    t.after(() => Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: savedReader }))
    t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
      if (url === source) return png()
      if (url === imageUrl) {
        assert.equal(new Headers(init?.headers).has('Authorization'), false)
        assert.equal(init?.credentials, 'omit')
        return png()
      }
      assert.equal(url, '/api/proxy')
      const headers = new Headers(init?.headers)
      const target = new URL(headers.get('x-target-url')!)
      assert.equal(target.origin, app.origin)
      assert.equal(headers.get('authorization'), 'Bearer ' + key)
      dispatched.push(target.pathname)
      if (target.pathname === RH_INFO) {
        assert.equal(target.search, '?webappId=' + app.appId)
        return json({ code: 0, data: { nodeInfoList } })
      }
      if (target.pathname === RH_UPLOAD) {
        assert.ok(init?.body instanceof FormData)
        assert.equal((init.body.get('file') as File).type, 'image/png')
        return json({ code: 0, data: { fileName: 'openapi/reference.png' } })
      }
      if (target.pathname === RH_RUN) {
        assert.equal(preparing, 1)
        assert.deepEqual(JSON.parse(String(init?.body)), { webappId: app.appId, nodeInfoList: [
          { nodeId: '52', fieldName: 'text', fieldValue: '保留姿势，改成黑白线稿' },
          { nodeId: '37', fieldName: 'image', fieldValue: 'openapi/reference.png' },
        ] })
        return json({ code: 0, data: { taskId } })
      }
      assert.equal(target.pathname, RH_QUERY)
      assert.equal(submitted[0]?.taskId, taskId)
      assert.deepEqual(JSON.parse(String(init?.body)), { taskId })
      return json({ status: 'SUCCESS', results: [{ url: imageUrl, outputType: 'png' }] })
    })
    const config = structuredClone(DEFAULT_API_CONFIG)
    config.activeProvider = provider
    config.providers[provider].apiKey = key
    const result = await generateCharacterImage({ recipe, prompt: '保留姿势，改成黑白线稿', config,
      onSubmitting: async () => { preparing++ },
      onSubmitted: async (task) => { submitted.push(task as RunningHubTaskHandle) },
    })
    assert.deepEqual(dispatched, [RH_INFO, RH_UPLOAD, RH_RUN, RH_QUERY])
    assert.equal(submitted[0].baseUrl, app.origin)
    assert.deepEqual(result, { imageUrl: source, sourceImageUrl: imageUrl, providerUsed: provider, modelUsed: RUNNINGHUB_MODEL_NAME })
  })
}

test('RunningHub reference access failures never reach task submission', async t => {
  let status: 401 | 403 = 401
  const paths:string[]=[]
  t.mock.method(globalThis, 'fetch', async (url:string, init?:RequestInit) => {
    if (url === source) return png()
    const target = new URL(new Headers(init?.headers).get('x-target-url')!)
    paths.push(target.pathname)
    if (target.pathname === RH_INFO) return json({ code: 0, data: { nodeInfoList } })
    assert.equal(target.pathname, RH_UPLOAD)
    return json({ message:'private-response-must-not-appear' },status)
  })
  for (const provider of ['runninghub-cn','runninghub-global'] as const) {
    await assert.rejects(generateWithRunningHub({provider,apiKey:'fixture',prompt:'图像编辑',recipe}),
      error => error instanceof ReferenceUploadAccessError && error.status === status)
    status=403
  }
  assert.deepEqual(paths,[RH_INFO,RH_UPLOAD,RH_INFO,RH_UPLOAD])
})

test('uncertain RunningHub submission is not replayed and does not produce a false task ID', async (t) => {
  let submit = 0
  let task = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === source) return png()
    const target = new URL(new Headers(init?.headers).get('x-target-url')!)
    if (target.pathname === RH_INFO) return json({ code: 0, data: { nodeInfoList } })
    if (target.pathname === RH_UPLOAD) return json({ code: 0, data: { fileName: 'openapi/mock.png' } })
    assert.equal(target.pathname, RH_RUN)
    submit++
    throw new TypeError('offline')
  })
  await assert.rejects(generateWithRunningHub({ provider: 'runninghub-cn', apiKey: 'fixture', prompt: '图像编辑', recipe,
    onSubmitted: async () => { task++ },
  }), /提交结果未知/)
  assert.equal(submit, 1)
  assert.equal(task, 0)
})

test('proxy allows only same-region known applications and strips credentials from media', async (t) => {
  const calls: { url: URL; headers: Headers; body: RequestInit['body'] }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const req = new URL(url)
    calls.push({ url: req, headers: new Headers(init?.headers), body: init?.body })
    return req.hostname === 'rh-images.xiaoyaoyou.com' ? png() : json({ code: 0 })
  })
  const send = (url: string, method: 'GET' | 'POST', body?: unknown, key = 'proxy-test') =>
    handleProxy({ request: new Request('http://localhost/api/proxy', {
      method, headers: { 'x-target-url': url, ...(key ? { authorization: 'Bearer ' + key } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }) })
  assert.equal((await send(cn.origin + RH_INFO + '?webappId=' + intl.appId, 'GET')).status, 403)
  assert.equal((await send(cn.origin + RH_INFO + '?webappId=' + cn.appId + '&apiKey=leak', 'GET')).status, 403)
  assert.equal((await send(cn.origin + RH_INFO + '?webappId=' + cn.appId, 'GET', undefined, '')).status, 401)
  assert.equal((await send(intl.origin + RH_INFO + '?webappId=' + intl.appId, 'GET')).status, 200)
  assert.equal(calls[0].url.searchParams.get('apiKey'), 'proxy-test')
  assert.equal(calls[0].url.searchParams.get('webappId'), intl.appId)
  assert.equal((await send(cn.origin + RH_RUN, 'POST', { webappId: intl.appId, nodeInfoList })).status, 400)
  assert.equal((await send(cn.origin + '/task/openapi/delete', 'POST', {})).status, 403)
  assert.equal((await send(cn.origin + RH_RUN, 'POST', { webappId: cn.appId, nodeInfoList, apiKey: 'wrong-key' })).status, 200)
  assert.equal(JSON.parse(String(calls[1].body)).apiKey, 'proxy-test')
  assert.equal((await send(imageUrl, 'GET')).status, 200)
  assert.equal(calls[2].headers.has('authorization'), false)
  assert.equal((await send('https://rh-images.xiaoyaoyou.com/input/example.png', 'GET')).status, 403)
})
