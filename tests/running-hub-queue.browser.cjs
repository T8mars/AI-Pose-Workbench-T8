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
    let release = false, peak = 0, denyGlobal = false, failDownload = false
    let repeatedSlot = false
    const metadataReads = []
    const brokenResult = 'https://rh-images.xiaoyaoyou.com/fixture/output/recovery.png'
    let downloadTaskId = '', conflictId = ''
    await page.route('**/api/proxy', async route => {
      const request = route.request()
      const url = new URL(request.headers()['x-target-url'])
      if (url.href === photo || url.href === brokenResult) {
        assert.equal(request.headers().authorization, undefined)
        if (url.href === brokenResult && failDownload) return route.fulfill({ status: 502 })
        return route.fulfill({ contentType: 'image/png', body: png })
      }
      const region = hosts[url.hostname]
      assert.ok(region)
      assert.equal(request.headers().authorization, 'Bearer ' + region.key)
      if (url.pathname === '/api/webapp/apiCallDemo') {
        assert.equal(url.searchParams.get('webappId'), region.appId)
        assert.equal(request.method(), 'GET')
        assert.equal(request.postData(), null)
        metadataReads.push(url.hostname)
        if (denyGlobal && url.hostname === 'www.runninghub.ai') return route.fulfill({ status: 403, json: { code: 1, message: 'private-vendor-marker' } })
        return route.fulfill({ json: { code: 0, data: { nodeInfoList: [
          { nodeId: '1', fieldName: 'prompt', fieldType: 'STRING' },
          { nodeId: '8', fieldName: 'image', fieldType: 'IMAGE' },
          ...(repeatedSlot ? [{ nodeId: '8', fieldName: 'image', fieldType: 'IMAGE' }] : []),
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
        if (prompt === 'fixture missing download') downloadTaskId = taskId
        requests.set(taskId, url.hostname)
        if (prompt === 'receipt conflict' || prompt === 'capacity hold') {
          newPosts.push({ host:url.hostname, prompt })
          if (prompt === 'receipt conflict') conflictId = taskId
          return route.fulfill({json:{code:421,msg:'private-vendor-marker',data:prompt === 'receipt conflict' ? {taskId} : {}}})
        }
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
      return route.fulfill({ json: { status: 'SUCCESS', results: [{ url: taskId === downloadTaskId ? brokenResult : photo, outputType: 'png' }] } })
    })

    await page.goto(base + '/studio')
    const generate = page.getByRole('button', { name: '生成角色图', exact: true })
    await generate.waitFor()
    const preflight = page.getByRole('region', { name: '生成前检查', exact: true })
    if (process.env.PHASE02_BASELINE_PROBE === '1') {
      console.log('baseline preflight panels=' + await preflight.count())
      assert.equal(await preflight.count(), 0)
      await page.goto(base + '/settings')
      await page.getByRole('button', { name: '获取国内 API Key' }).or(page.getByRole('link', { name: '获取国内 API Key' })).waitFor()
      const checks = await page.getByRole('button', { name: '检查配置（只读）' }).count()
      assert.equal(checks, 0)
      console.log('baseline read-only check buttons=' + checks + '; intercepted generation POST=' + newPosts.length)
      return
    }
    await preflight.getByText('请提供编辑提示词和至少一张参考图。', { exact: true }).waitFor()
    assert.match(await preflight.innerText(), /RunningHub 国内.*Qwen Image 2.1 编辑/s)
    assert.match(await preflight.innerText(), /本次提交 1 个任务 · 每个任务 0 张参考图 · 输出 由应用决定/)
    await generate.click()
    await page.getByText('请提供编辑提示词和至少一张参考图。', { exact: true }).last().waitFor()
    assert.deepEqual([metadataReads.length, uploads.size, newPosts.length], [0, 0, 0])
    // With a configured channel and no reference, the primary action leads
    // straight to the picker. It must not call the network.
    const picker = page.getByRole('dialog', { name: '从图库选择' })
    await picker.waitFor()
    const search = picker.getByRole('textbox', { name: '搜索图库' })
    const order = picker.getByRole('combobox', { name: '图库排序' })
    const category = picker.getByRole('combobox', { name: '筛选分类' })
    const cards = picker.locator('button[title][aria-pressed]')
    // Derive allowed newest titles independently of gallery sort code; new
    // catalog batches should never change what the older ID search asserts.
    const maintained = require('../src/api/maintainedAssets.json')
    const allowed = {
      人像: maintained.portrait,
      服装: maintained.costume.filter(x => !x.敏感 && !['内衣・睡衣','性感穿搭','性感汉服'].includes(x.分类)),
      姿势: maintained.pose.filter(x => x.体系 === '全身单人・标准系'),
    }
    const latest = []
    for (const [tab, keyword, expected] of [
      ['人像', 'T8-FACE-JP-001', /日系短波波/],
      ['服装', '', null],
      ['姿势', 'P080', /踏台回望/],
    ]) {
      await picker.getByRole('tab', { name: tab }).click()
      await cards.first().waitFor()
      await order.click()
      const option = page.getByRole('option', { name: '最新', exact: true })
      await option.waitFor()
      await option.click()
      await cards.first().waitFor()
      const newest = allowed[tab].map(x => x.catalogAddedOn).filter(Boolean).sort().at(-1)
      const titles = allowed[tab].filter(x => x.catalogAddedOn === newest).map(x => x.标题 || x.服装名称 || x.姿势名称)
      assert.ok(newest && titles.length)
      const firstTitle = await cards.first().getAttribute('title')
      assert.ok(titles.includes(firstTitle), tab + ' newest ' + newest + ': ' + firstTitle)
      if (tab === '人像') {
        await category.click()
        await page.getByRole('option', { name: '短发', exact: true }).click()
        assert.match(await order.innerText(), /最新/)
        assert.match(await category.innerText(), /短发/)
        await category.click()
        await page.getByRole('option', { name: '全部分类' }).click()
      }
      if (keyword) {
        await search.fill(keyword)
        await picker.getByTitle(expected).first().waitFor()
        assert.match(await cards.first().getAttribute('title'), expected)
      }
      if (tab === '服装') {
        await search.fill('T8-SXY-LOCAL-001')
        await picker.getByText('没有找到匹配的素材', { exact: true }).waitFor()
        assert.equal(await cards.count(), 0)
      }
      latest.push(tab)
    }
    await picker.getByRole('tab', { name: '人像' }).click()
    assert.equal(await search.inputValue(), 'T8-FACE-JP-001')
    assert.match(await order.innerText(), /最新/)
    await picker.getByRole('button', { name: '清除筛选' }).click()
    assert.equal(await search.inputValue(), '')
    assert.match(await order.innerText(), /默认顺序/)
    await picker.getByRole('tab', { name: '服装' }).click()
    assert.equal(await search.inputValue(), 'T8-SXY-LOCAL-001')
    await picker.getByText('没有找到匹配的素材', { exact: true }).waitFor()
    console.log('图库：三类独立「最新」，可叠加分类，切页记住筛选，清除仅影响当前页，安全模式保留。')
    console.log('生成前检查：空参考图拦截；应用输入 GET、上传 POST、生成 POST 均为 0。')
    await picker.getByRole('button', { name: '完成选图', exact: true }).click()

    await page.goto(base + '/settings')
    const check = page.getByRole('button', { name: '检查配置（只读）' })
    await check.click()
    await page.getByText('应用输入可读，最多接收 1 张参考图。', { exact: true }).waitFor()
    await page.getByRole('button', { name: /RunningHub 海外/ }).click()
    await page.getByText('连接未验证', { exact: true }).waitFor()
    denyGlobal = true
    await check.click()
    await page.getByText('访问被拒绝。请核对该地区的 API Key 和应用权限。', { exact: true }).waitFor()
    assert.equal(await page.locator('body').getByText('private-vendor-marker').count(), 0)
    denyGlobal = false
    await page.getByRole('button', { name: /RunningHub 国内/ }).click()
    assert.deepEqual(metadataReads, ['www.runninghub.cn','www.runninghub.ai'])
    assert.deepEqual([uploads.size, newPosts.length], [0, 0])
    console.log('设置只读检查：国内/海外各一个 GET，独立 Key，应用拒绝不显示原始响应；上传 POST、生成 POST 均为 0。')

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
    await preflight.getByRole('button',{name:'检查这套参考'}).click()
    await preflight.getByText(/槽位匹配/).waitFor()
    assert.deepEqual([metadataReads.length,uploads.size,newPosts.length],[3,0,0])
    repeatedSlot = true
    await preflight.getByRole('button',{name:'检查这套参考'}).click()
    await preflight.getByText(/应用第 2 个图片槽位异常/).waitFor()
    await preflight.getByRole('button',{name:'查看槽位'}).click()
    assert.ok(await preflight.locator('details[data-sent-references][open] summary:focus').count())
    assert.deepEqual([metadataReads.length,uploads.size,newPosts.length],[4,0,0])
    repeatedSlot = false
    await preflight.getByRole('button',{name:'检查这套参考'}).click()
    await preflight.getByText(/槽位匹配/).waitFor()
    await prompt.fill('fixture CN two')
    await counts.getByRole('button', { name: '2', exact: true }).click()
    await page.getByRole('button', { name: '核对 2 个任务', exact: true }).click()
    await page.getByRole('button', { name: '确认提交 2 项', exact: true }).click()
    await waitFor(() => newPosts.length === 2)
    const add = page.getByRole('button', { name: '核对 2 个任务', exact: true })
    assert.equal(await add.isEnabled(), true)
    await page.getByRole('combobox').filter({ hasText: 'RunningHub 国内' }).click()
    await page.getByRole('option', { name: 'RunningHub 海外', exact: true }).click()
    assert.equal(await preflight.getByText(/槽位匹配/).count(),0)
    await prompt.fill('fixture Global two')
    await add.click()
    await page.getByRole('button',{name:'确认提交 2 项',exact:true}).click()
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
    await page.getByText(/没有收到可靠回执/).waitFor()
    assert.equal(await page.getByRole('button', { name: '重试', exact: true }).count(), 0)
    failDownload = true
    await prompt.fill('fixture missing download')
    await page.getByRole('button', { name: '追加生成 · 1 张', exact: true }).click()
    await page.getByText(/原任务未能下载有效图片/).waitFor()
    assert.ok(queried.has(downloadTaskId))
    assert.equal(newPosts.length, 6)
    failDownload = false
    await page.getByRole('button', { name: '查询原任务', exact: true }).click()
    await page.getByText('已完成 1/1', { exact: true }).waitFor()
    assert.equal(newPosts.length, 6)
    console.log('结果恢复：下载曾失败，查询原编号后完成；恢复前后生成 POST 都是 6。')
    await prompt.fill('receipt conflict')
    await page.getByRole('button', { name: '追加生成 · 1 张', exact: true }).click()
    const conflict = page.getByText(/需核对：平台同时返回/)
    await conflict.waitFor()
    assert.ok(conflictId && !queried.has(conflictId))
    await page.reload()
    await conflict.waitFor()
    assert.equal(await page.getByText('private-vendor-marker').count(),0)
    assert.equal(await page.getByRole('button',{name:'重试',exact:true}).count(),0)
    assert.ok(!queried.has(conflictId))
    await page.getByRole('button',{name:'查询原任务',exact:true}).click()
    await page.getByText('已完成 1/1',{exact:true}).waitFor()
    assert.equal(newPosts.length,7)
    assert.ok(queried.has(conflictId))
    await prompt.fill('capacity hold')
    await counts.getByRole('button',{name:'2',exact:true}).click()
    await add.click()
    await page.getByRole('button',{name:'确认提交 2 项',exact:true}).click()
    const stage=page.getByRole('button',{name:'限流 2 项移回待提交'})
    await stage.waitFor()
    assert.equal(newPosts.length,9)
    page.once('dialog',d=>d.accept())
    await stage.click()
    await page.getByText('运行 0 · 待提交 2',{exact:true}).waitFor()
    await page.reload()
    await page.getByText('运行 0 · 待提交 2',{exact:true}).waitFor()
    assert.equal(newPosts.length,9)
    console.log('本套参考检查只读，换区作废；421 带编号：刷新无重投、手动查原区，7 次提交不变。明确拒绝的 2 项移回待提交，刷新前后均 9 次。')
    assert.deepEqual(errors, [])
    console.log('RunningHub：国内 2 + 海外 2 在原任务跟踪时并行，峰值 5；两地区各上传一次；刷新只查询，未知回执未重发。')
  } finally {
    if (browser) await browser.close()
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
