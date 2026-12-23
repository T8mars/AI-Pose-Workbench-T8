// Local acceptance: all provider HTTP requests are intercepted. The same probe accepts a pre-change build.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const base = 'http://127.0.0.1:4213'
const queueKey = 'pose_atlas_seedance_batch_v1'
const cfgKey = 'pose_atlas_api_config_v3'
const recipeKey = 'pose_atlas_recipe_v3'
const historyKey = 'pose_atlas_history_v3'
const task1 = '2222222222222222221'
const task2 = '2222222222222222222'
const result = 'https://rh-images.xiaoyaoyou.com/fixture/output/result.png'
const zzresult = 'https://media.seedance.nz/fixture/result.png'
const outDir = process.argv[2]
const getButton = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const editor = page => page.locator('main textarea').last()
const preflight = page => page.getByRole('region', { name: '生成前检查' })
const scope = page => page.locator('#studio-batch-results')
const rows = page => preflight(page).getByRole('list', { name: '参考图顺序' }).getByRole('listitem')

async function until(fn, label, ms = 18000) {
  const end = Date.now() + ms
  do { if (await fn()) return; await delay(85) } while (Date.now() < end)
  throw new Error('Timed out: ' + label)
}

async function disk(page, get, put) {
  return page.evaluate(async ({ get, put }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('pose_atlas_studio_db', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('kv_store')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('kv_store', put ? 'readwrite' : 'readonly')
        const kv = tx.objectStore('kv_store')
        for (const [key, value] of Object.entries(put || {})) kv.put(value, key)
        const req = get && kv.get(get)
        tx.oncomplete = () => resolve(req?.result)
        tx.onabort = tx.onerror = () => reject(tx.error)
      })
    } finally { db.close() }
  }, { get, put })
}

async function boot(context, provider) {
  await context.route(url => url.origin !== base, route => route.abort())
  await context.route(base + '/fixture', route => route.fulfill({ body: '<title>fixture</title>', contentType: 'text/html' }))
  const page = await context.newPage()
  await page.goto(base + '/fixture')
  const images = await page.evaluate(({ cfgKey, provider }) => {
    localStorage.setItem(cfgKey, JSON.stringify({ activeProvider: provider, useProxy: true, sendStitchedSheet: provider === 'seedance',
      providers: { seedance: { apiKey: 'fixture-zz', model: 'qwen-image-global-2.1' }, 'runninghub-cn': { apiKey: 'fixture-cn' } } }))
    return ['#e00', '#0e0', '#00e', '#ee0'].map(color => {
      const c = document.createElement('canvas')
      c.width = 24; c.height = 24
      c.getContext('2d').fillStyle = color
      c.getContext('2d').fillRect(0, 0, 24, 24)
      return c.toDataURL()
    })
  }, { cfgKey, provider })
  const [face, garment, pose, extra] = images
  const fixture = { portrait: { id: 'face', 标题: '夹具人像', 原图: face, 缩略图: face },
    costume: { id: 'costume', 分类: '外套', 服装名称: '夹具服装', selectedView: 'side', 原图: garment, 预览图: garment, 缩略图: garment,
      views: [{ id: 'side', label: '侧面', 原图: garment, 缩略图: garment, 预览图: garment }] },
    pose: { id: 'pose', 姿势名称: '夹具姿势', 角度: '俯视', 原图: '/img/fixture-pose.png', 缩略图: pose, useDepth: true },
    extraImages: [{ id: 'extra', name: '附图乙', url: extra }] }
  const blobs = images.map(url => Buffer.from(url.split(',')[1], 'base64'))
  await context.route(base + '/img/depth/fixture-pose.webp', route => route.fulfill({ body: blobs[2], contentType: 'image/png' }))
  await disk(page, null, { [recipeKey]: provider === 'seedance' ? fixture : { portrait: fixture.portrait, costume: null, pose: null, extraImages: [] } })
  return { page, blobs }
}

function mock(context, blobs) {
  const posts = [], uploads = [], reads = [], queries = [], downloads = [], errors = []
  const state = { released: false, failA2: false, preparationGate: null }
  for (const page of context.pages()) page.on('pageerror', e => errors.push(e.message))
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)))
  const ready = context.route(base + '/api/proxy', async route => {
    try {
      const rq = route.request()
      const target = new URL(rq.headers()['x-target-url'])
      if ([result, zzresult].includes(target.href)) {
        downloads.push(target.href)
        return await route.fulfill({ body: blobs[0], contentType: 'image/png' })
      }
      const rh = target.hostname === 'www.runninghub.cn'
      assert.equal(rq.headers().authorization, rh ? 'Bearer fixture-cn' : 'Bearer fixture-zz')
      if (target.pathname === '/api/webapp/apiCallDemo') {
        reads.push(target.href)
        if (state.preparationGate) { await state.preparationGate; if (state.released) await delay(10) }
        return await route.fulfill({ json: { code: 0, data: { nodeInfoList: [
          { nodeId: '23', fieldName: 'prompt', fieldType: 'STRING' },
          ...['91', '3', '71', '11'].map(nodeId => ({ nodeId, fieldName: 'image', fieldType: 'IMAGE' })),
        ] } } })
      }
      if (['/openapi/v2/media/upload/binary', '/v1/files/upload'].includes(target.pathname)) {
        const index = blobs.findIndex(blob => rq.postDataBuffer().includes(blob))
        const name = ['face', 'garment', 'depth', 'extra'][index] || 'sheet'
        uploads.push([rh ? 'RH' : 'ZZ', name])
        return await route.fulfill({ json: rh ? { code: 0, data: { fileName: 'upload/' + name } } : { url: 'https://example.test/' + name } })
      }
      if (['/task/openapi/ai-app/run', '/v1/image/generations'].includes(target.pathname)) {
        const body = rq.postDataJSON()
        const prompt = rh ? body.nodeInfoList[0].fieldValue : body.prompt
        posts.push({ prompt, body })
        if (!rh) return await route.fulfill({ json: { task_id: 'zz-fixture' } })
        if (prompt === 'A2 sample' && state.failA2) return await route.abort('connectionreset')
        return await route.fulfill({ json: { code: 0, data: { taskId: prompt === 'A1 sample' ? task1 : task2 } } })
      }
      if (!rh && target.pathname === '/v1/image/generations/zz-fixture') {
        return await route.fulfill({ json: { data: { status: 'SUCCESS', result_url: zzresult } } })
      }
      assert.equal(target.pathname, '/openapi/v2/query')
      const { taskId } = rq.postDataJSON()
      queries.push(taskId)
      if (taskId === task1 && !state.released) return await route.fulfill({ json: { status: 'RUNNING' } })
      return await route.fulfill({ json: { status: 'SUCCESS', results: [{ url: result, outputType: 'png' }] } })
    } catch (e) {
      if (!String(e).includes('Target page, context or browser has been closed')) errors.push(e.message)
      await route.abort().catch(() => {})
    }
  })
  return { state, ready, posts, uploads, reads, queries, downloads, errors }
}

async function testQueue(browser) {
  const ctx = await browser.newContext({ locale: 'zh-CN' })
  try {
    const { page, blobs } = await boot(ctx, 'runninghub-cn')
    const net = mock(ctx, blobs)
    await net.ready
    await page.goto(base + '/studio')
    await editor(page).fill('A1 sample')
    await getButton(page, '生成角色图').click()
    await until(() => net.queries.includes(task1), 'A1 accepted and polled')
    const save = getButton(page, '保存为待提交')
    if (!(await save.count())) {
      assert.equal(await preflight(page).getByText('参考图发送清单', { exact: true }).count(), 0)
      assert.equal(await getButton(page, '暂停跟踪（保留记录）').count(), 1)
      assert.deepEqual(net.posts.map(entry => entry.prompt), ['A1 sample'])
      console.log('旧版：直接生成 A1 会提交；没有暂存或参考图发送清单，只有暂停跟踪。')
      return false
    }
    await editor(page).fill('A2 sample'); await save.click()
    await until(async () => (await disk(page, queueKey)).batches.length === 2, 'A2 saved')
    await editor(page).fill('B1 sample'); await save.click()
    await until(async () => (await disk(page, queueKey)).batches.length === 3, 'B1 saved')
    assert.deepEqual([net.posts.length, net.reads.length, net.uploads.length], [1, 1, 1])
    const stored = await disk(page, queueKey)
    const [a1, a2, b1] = stored.batches.map(batch => batch.items[0].id)
    assert.equal(JSON.stringify(stored).includes('fixture-cn'), false)
    const a2box = p => p.locator('#studio-task-' + a2).getByRole('checkbox', { name: '选择任务 #1' })
    const selectA2 = async p => { await getButton(p, /^批次 2/).click(); await a2box(p).check() }
    const p2 = await ctx.newPage()
    await p2.goto(base + '/studio')
    await selectA2(page); await selectA2(p2)
    let freePreparation
    net.state.preparationGate = new Promise(resolve => { freePreparation = resolve })
    await page.bringToFront()
    await getButton(page, '只提交选中的 1 项').click()
    await until(() => net.reads.length === 2, 'A2 enters preparation')
    await getButton(p2, '暂停新提交').click()
    await page.getByText('新提交已暂停；已发送的任务继续跟踪。恢复后不会自动发送暂存项。', { exact:true }).waitFor()
    const queriesBefore = net.queries.length
    const currentDownloads = net.downloads.length
    net.state.released = true
    freePreparation(); net.state.preparationGate = null
    await until(async () => (await disk(page, historyKey))?.some(item => item.id === a1), 'A1 saves while submissions paused')
    assert.ok(net.queries.slice(queriesBefore).includes(task1))
    assert.equal(net.downloads.length, currentDownloads + 1)
    assert.equal(net.posts.length, 1)
    await getButton(page, '允许新提交').click()
    await until(async () => !(await disk(page, queueKey)).submissionPaused, 'new submissions allowed')
    // Authorizing consumes that window's selection, even if preparation was paused.
    // Reselect explicitly before racing two live approvals of the same item.
    await a2box(page).check()
    await a2box(p2).check()
    for (const win of [page, p2]) {
      await until(async () => await getButton(win, '只提交选中的 1 项').isEnabled(), 'window resumes new submissions')
    }
    net.state.failA2 = true
    // Two live windows authorize the very same local item; double-click one of them.
    await Promise.all([page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent === '只提交选中的 1 项')
      button.click(); button.click()
    }), p2.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.textContent === '只提交选中的 1 项')
      button.click()
    })])
    await until(async () => (await disk(page, queueKey)).batches[1].items[0].status === 'unknown', 'A2 loses receipt')
    assert.deepEqual(net.posts.map(p => p.prompt), ['A1 sample', 'A2 sample'])
    assert.deepEqual(net.uploads, [['RH', 'face'], ['RH', 'face']])
    await p2.close()
    await page.reload()
    await scope(page).waitFor()
    await getButton(page, /^批次 2/).click()
    await page.locator('#studio-task-' + a2).getByText('待确认任务', { exact: true }).waitFor()
    await page.getByRole('textbox', { name: '已确认的任务编号' }).fill(task2)
    await getButton(page, '按编号恢复（只查询）').click()
    await until(async () => (await disk(page, historyKey))?.some(item => item.id === a2), 'A2 recovers by known id without resubmission')
    assert.deepEqual(net.posts.map(entry => entry.prompt), ['A1 sample', 'A2 sample'])
    assert.equal((await disk(page, queueKey)).batches[2].items[0].id, b1)
    assert.equal((await disk(page, queueKey)).batches[2].items[0].status, 'queued')
    assert.deepEqual(net.errors, [])
    console.log('新版队列：A1 暂停期间查询原 ID 并取图；A2 双窗/双击 POST=1，断流后重开只查原 ID；B1 上传=0、POST=0，仍为未提交。')
    return true
  } finally { await ctx.close() }
}

async function testReferences(browser) {
  const ctx = await browser.newContext({ locale: 'zh-CN' })
  try {
    const { page, blobs } = await boot(ctx, 'seedance')
    const net = mock(ctx, blobs)
    await net.ready
    await page.goto(base + '/studio')
    await preflight(page).getByText('参考图发送清单', { exact: true }).click()
    const names = await rows(page).allTextContents()
    assert.match(names[1], /图2 · 服装 · 夹具服装 · 侧面/)
    assert.match(names[2], /图3 · 姿势 · 夹具姿势 · 俯视 · 深度图/)
    assert.match(names[4], /图5 · 合成拼图/)
    const manual = '保留图1，按图2设计颜色，参考图3。'
    await editor(page).fill(manual)
    await getButton(page, '清除服装参考图').click()
    await page.getByText(/原：服装.*现：姿势/).waitFor()
    assert.equal(await editor(page).inputValue(), manual)
    assert.deepEqual((await rows(page).allTextContents()).map(s => s.split(' · ')[1]), ['人像', '姿势', '附加图', '合成拼图'])
    assert.deepEqual([net.reads.length, net.posts.length, net.uploads.length], [0, 0, 0])
    await getButton(page, '生成角色图').click()
    await until(() => net.posts.length === 1, 'ZZAI submit')
    assert.deepEqual(net.posts[0].body.images, ['face','depth','extra','sheet'].map(name => 'https://example.test/' + name))
    assert.equal(net.posts[0].body.prompt, manual)
    await page.getByRole('combobox').filter({ hasText: /真真 AI/ }).first().click()
    await page.getByRole('option', { name: 'RunningHub 国内', exact: true }).click()
    await page.getByText('生成渠道已切换，请重新核对图号。').waitFor()
    await preflight(page).getByText('当前 RunningHub 应用不发送拼图。').waitFor()
    assert.equal(await rows(page).count(), 3)
    assert.equal(net.reads.length, 0)
    await getButton(page, '生成角色图').click()
    await until(() => net.posts.length === 2, 'RH submit')
    assert.deepEqual(net.posts[1].body.nodeInfoList.slice(1).map(row => [row.nodeId, row.fieldValue]),
      [['91','upload/face'], ['3','upload/depth'], ['71','upload/extra']])
    const actual = scope(page).getByText('参考图发送清单', { exact: true }).last()
    await actual.click()
    assert.match(await scope(page).getByRole('list', { name: '参考图顺序' }).innerText(), /图2 · 姿势.*3\.image/s)
    assert.deepEqual(net.errors, [])
    console.log('新版清单：只看预览 GET/上传/POST=0；真真 AI 人像→姿势深度→附图→拼图，RunningHub 节点 91→3→71、不发拼图；删服装和换渠道均提醒，手写词不变。')
  } finally { await ctx.close() }
}

async function main() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4213', '--strictPort', ...(outDir ? ['--outDir', outDir] : [])],
    { stdio: ['ignore','pipe','pipe'], windowsHide: true })
  let log = ''
  server.stdout.on('data', b => log += b)
  server.stderr.on('data', b => log += b)
  let browser
  try {
    await until(() => log.includes(base), 'Vite preview: ' + log)
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
    if (await testQueue(browser)) await testReferences(browser)
  } finally { await browser?.close(); server.kill() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
