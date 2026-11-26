// Local browser test of RunningHub batches and the shared reference picker; never calls a vendor.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

const base = 'http://127.0.0.1:4186'
const hosts = {
  'www.runninghub.cn': { key: 'test-cn', appId: '2103914608196145154' },
  'www.runninghub.ai': { key: 'test-global', appId: '2103915003115216897' },
}
const legacy = '2103000000000000000'
const photo = 'https://rh-images.xiaoyaoyou.com/fixture/output/result.png'
async function main() {
  const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
    '--port', '4186', '--strictPort', ...(process.env.TEST_OUT_DIR ? ['--outDir', process.env.TEST_OUT_DIR] : [])],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let serverLog = ''
  preview.stdout.on('data', b => { serverLog += b })
  preview.stderr.on('data', b => { serverLog += b })
  let browser
  try {
    for (let i = 0; i < 60 && !serverLog.includes('127.0.0.1:4186'); i++) {
      if (preview.exitCode !== null) throw Error(serverLog)
      await delay(250)
    }
    assert.match(serverLog, /127\.0\.0\.1:4186/)
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
    const page = await browser.newPage({ viewport: { width: 1500, height: 980 }, locale: 'zh-CN' })
    page.setDefaultTimeout(12_000)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.route('https://**/*', route => route.abort())
    await page.route(base + '/queue-test-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>fixture</title>' }))
    await page.goto(base + '/queue-test-fixture')
    await page.evaluate(() => {
      localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({
        activeProvider: 'runninghub-cn',
        providers: { 'runninghub-cn': { apiKey: 'test-cn' }, 'runninghub-global': { apiKey: 'test-global' } },
      }))
    })
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 48
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#296fcd'
      ctx.fillRect(0, 0, 48, 48)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    const newPosts = [], requests = new Map(), queried = new Set(), running = new Set(), uploads = new Map()
    let release = false, peak = 0
    await page.route('**/api/proxy', async route => {
      const request = route.request()
      const url = new URL(request.headers()['x-target-url'])
      if (url.href === photo) {
        assert.equal(request.headers().authorization, undefined)
        return route.fulfill({ contentType: 'image/png', body: png })
      }
      const region = hosts[url.hostname]
      assert.ok(region)
      assert.equal(request.headers().authorization, 'Bearer ' + region.key)
      if (url.pathname === '/api/webapp/apiCallDemo') {
        assert.equal(url.searchParams.get('webappId'), region.appId)
        return route.fulfill({ json: { code: 0, data: { nodeInfoList: [
          { nodeId: '1', fieldName: 'prompt', fieldType: 'STRING' },
          { nodeId: '8', fieldName: 'image', fieldType: 'IMAGE' },
        ] } } })
      }
      if (url.pathname === '/openapi/v2/media/upload/binary') {
        uploads.set(url.hostname, (uploads.get(url.hostname) ?? 0) + 1)
        return route.fulfill({ json: { code: 0, data: { fileName: 'openapi/reference.png' } } })
      }
      if (url.pathname === '/task/openapi/ai-app/run') {
        const payload = request.postDataJSON()
        assert.equal(payload.webappId, region.appId)
        assert.equal(payload.nodeInfoList[1].fieldValue, 'openapi/reference.png')
        const prompt = payload.nodeInfoList[0].fieldValue
        if (prompt === 'fixture unknown') {
          newPosts.push({ host: url.hostname, prompt })
          return route.fulfill({ status: 503, json: {} })
        }
        const taskId = String(1 + requests.size).padStart(19, '2')
        requests.set(taskId, url.hostname)
        newPosts.push({ host: url.hostname, prompt })
        running.add(taskId)
        peak = Math.max(peak, running.size)
        return route.fulfill({ json: { code: 0, data: { taskId } } })
      }
      assert.equal(url.pathname, '/openapi/v2/query')
      const { taskId } = request.postDataJSON()
      assert.equal(url.hostname, taskId === legacy ? 'www.runninghub.cn' : requests.get(taskId))
      queried.add(taskId)
      running.add(taskId)
      peak = Math.max(peak, running.size)
      if (!release) return route.fulfill({ json: { status: 'RUNNING' } })
      running.delete(taskId)
      return route.fulfill({ json: { status: 'SUCCESS', results: [{ url: photo, outputType: 'png' }] } })
    })

    await page.goto(base + '/studio')
    const generate = page.getByRole('button', { name: '生成角色图', exact: true })
    await generate.waitFor()
    await page.getByRole('button', { name: '从图库选择' }).click()
    const picker = page.getByRole('dialog', { name: '从图库选择' })
    const search = picker.getByRole('textbox', { name: '搜索图库' })
    const category = picker.getByRole('combobox', { name: '筛选分类' })
    const cards = picker.locator('button[title][aria-pressed]')
    const latest = []
    for (const [tab, keyword, expected] of [
      ['人像', 'local-portrait-10', /本地人像 10/],
      ['服装', '', null],
      ['姿势', 'P080', /踏台回望/],
    ]) {
      await picker.getByRole('tab', { name: tab }).click()
      await cards.first().waitFor()
      await category.click()
      const option = page.getByRole('option', { name: '最新', exact: true })
      if (!(await option.count())) { await page.keyboard.press('Escape'); continue }
      await option.click()
      await cards.first().waitFor()
      if (expected) assert.match(await cards.first().getAttribute('title'), expected)
      if (keyword) {
        await search.fill(keyword)
        assert.match(await cards.first().getAttribute('title'), expected)
      }
      if (tab === '服装') {
        await search.fill('梅酒红')
        await picker.getByText('没有找到匹配的素材', { exact: true }).waitFor()
        assert.equal(await cards.count(), 0)
      }
      latest.push(tab)
    }
    console.log('图库「最新」：' + (latest.join('、') || '无'))
    await picker.getByRole('button', { name: '完成' }).click()

    // Simulate an already-submitted legacy task (as in the report), without submitting it.
    await page.goto(base + '/queue-test-fixture')
    await page.evaluate(async (taskId) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('pose_atlas_studio_db', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('kv_store')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv_store', 'readwrite')
        tx.objectStore('kv_store').put({
          provider: 'runninghub-cn', prompt: 'legacy prompt', summary: 'legacy reference', task: {
            provider: 'runninghub-cn', baseUrl: 'https://www.runninghub.cn', taskId,
            model: 'Qwen Image 2.1 编辑', submittedAt: Date.now(),
          },
        }, 'pose_atlas_active_task_v1')
        tx.oncomplete = resolve
        tx.onerror = reject
      })
      db.close()
    }, legacy)
    await page.goto(base + '/studio')
    await page.getByText(new RegExp(legacy)).waitFor()
    const waitFor = async (predicate) => {
      for (let i = 0; i < 150 && !predicate(); i++) await delay(100)
      assert.ok(predicate(), 'expected mocked requests in time')
    }
    await waitFor(() => queried.has(legacy))
    const counts = page.getByRole('group', { name: '出图数量' })
    if (!(await counts.count())) {
      const locked = page.getByRole('button', { name: '生成中…', exact: true })
      await locked.waitFor()
      assert.equal(await locked.isDisabled(), true)
      assert.equal(newPosts.length, 0)
      assert.deepEqual(errors, [])
      console.log('RunningHub：原任务正在查询；「生成中…」按钮禁用，无批次队列。')
      return
    }

    assert.deepEqual(latest, ['人像', '服装', '姿势'])
    await page.locator('main input[type=file][multiple]').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: png })
    await page.getByPlaceholder('备注(如:配饰/背景)').waitFor()
    const prompt = page.locator('main textarea').last()
    await prompt.fill('fixture CN two')
    await counts.getByRole('button', { name: '2', exact: true }).click()
    await page.getByRole('button', { name: '生成 2 张', exact: true }).click()
    await waitFor(() => newPosts.length === 2)
    const add = page.getByRole('button', { name: '追加生成 · 2 张', exact: true })
    assert.equal(await add.isEnabled(), true)
    await page.getByRole('combobox').filter({ hasText: 'RunningHub 国内' }).click()
    await page.getByRole('option', { name: 'RunningHub 海外', exact: true }).click()
    await prompt.fill('fixture Global two')
    await add.click()
    await waitFor(() => newPosts.length === 4 && queried.size === 5)
    assert.equal(peak, 5)
    assert.deepEqual(newPosts.map(x => x.prompt).sort(), ['fixture CN two','fixture CN two','fixture Global two','fixture Global two'])
    assert.deepEqual([...uploads.values()], [1, 1])
    await page.getByText('运行 4 · 待提交 0', { exact: true }).waitFor()
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'runninghub-batches.png'), fullPage: true })
    await page.reload()
    await page.getByText('运行 4 · 待提交 0', { exact: true }).waitFor()
    release = true
    await page.getByText('已完成 2/2', { exact: true }).waitFor()
    assert.equal(newPosts.length, 4)
    await prompt.fill('fixture unknown')
    await counts.getByRole('button', { name: '1', exact: true }).click()
    await page.getByRole('button', { name: '生成角色图', exact: true }).click()
    await page.getByRole('textbox', { name: '已确认的任务编号' }).waitFor()
    await page.reload()
    await page.getByRole('textbox', { name: '已确认的任务编号' }).waitFor()
    assert.equal(newPosts.length, 5)
    assert.deepEqual(errors, [])
    console.log('RunningHub：国内 2 + 海外 2 在原任务跟踪时并行，峰值 5；两地区各上传一次；刷新只查询，未知回执未重发。')
  } finally {
    if (browser) await browser.close()
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
