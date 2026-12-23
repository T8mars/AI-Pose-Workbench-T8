// Verify the publish-only model IDs against local browser history fixtures; no real uploads or publications.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))
const base = 'http://127.0.0.1:4189'
const display = 'Qwen Image 2.1 编辑'
const expected = 'qwen-image-global-2.1'
const fixture = [
  { id: 'CN', provider: 'runninghub-cn', model: display, expected, publish: true },
  { id: 'Global', provider: 'runninghub-global', model: display, expected, publish: true },
  { id: 'CN-App-ID', provider: 'runninghub-cn', model: '2103914608196145154', expected },
  { id: 'Global-App-ID', provider: 'runninghub-global', model: '2103915003115216897', expected },
  { id: 'Other-provider', provider: 'seedance', model: 'qwen-image-3.0-global-i2i', expected: 'qwen-image-3.0-global-i2i' },
  { id: 'Other-RH-model', provider: 'runninghub-cn', model: 'other-runninghub-model', expected: 'other-runninghub-model' },
]

async function main() {
  const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
    '--port', '4189', '--strictPort', ...(process.env.TEST_OUT_DIR ? ['--outDir', process.env.TEST_OUT_DIR] : [])],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let serverLog = '', browser
  preview.stdout.on('data', b => { serverLog += b })
  preview.stderr.on('data', b => { serverLog += b })
  try {
    for (let i = 0; i < 60 && !serverLog.includes('127.0.0.1:4189'); i++) {
      if (preview.exitCode !== null) throw Error(serverLog)
      await delay(250)
    }
    assert.match(serverLog, /127\.0\.0\.1:4189/)
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
    const errors = [], publishes = []
    let uploads = 0
    page.on('pageerror', error => errors.push(String(error)))
    await page.route('https://**/*', route => route.abort())
    await page.route(base + '/publish-test-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>fixture</title>' }))
    await page.route('**/api/proxy', async route => {
      const request = route.request()
      const url = new URL(request.headers()['x-target-url'])
      assert.equal(request.headers().authorization, 'Bearer gallery-local-fixture')
      assert.equal(url.host, 'www.zzai.app')
      if (url.pathname === '/v1/files/upload') {
        assert.equal(request.method(), 'POST')
        uploads++
        return route.fulfill({ json: { url: 'https://media.seedance.nz/gallery-local-fixture.png' } })
      }
      assert.equal(url.pathname, '/api/prompt-gallery/v1/mine-api')
      assert.equal(request.method(), 'POST')
      const payload = request.postDataJSON()
      publishes.push(payload)
      return route.fulfill({ status: 201, json: { success: true, data: {
        id: publishes.length, slug: 'local-gallery-test-' + publishes.length, status: 'published', title: payload.title,
      } } })
    })
    await page.goto(base + '/publish-test-fixture')
    await page.evaluate(async (items) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 24
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#047ac4'
      ctx.fillRect(0, 0, 24, 24)
      const image = canvas.toDataURL()
      localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({ providers: { seedance: { apiKey: 'gallery-local-fixture' } } }))
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('pose_atlas_studio_db', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('kv_store')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv_store', 'readwrite')
        tx.objectStore('kv_store').put(items.map(({ id, provider, model }) => ({
          id, provider, model, createdAt: 1795700000000, imageUrl: image, prompt: 'local gallery fixture prompt', recipeSummary: id,
        })), 'pose_atlas_history_v3')
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    }, fixture)
    await page.goto(base + '/history')
    const observed = []
    let blocked = 0
    for (const item of fixture) {
      const card = page.getByRole('listitem').filter({ has: page.getByText(item.id, { exact: true }) })
      await card.getByText(item.model, { exact: true }).waitFor()
      await card.getByRole('button', { name: '发到画廊', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '发到真真 AI 画廊', exact: true })
      const actual = await dialog.getByRole('textbox', { name: '实际模型 ID' }).inputValue()
      assert.equal(actual, item.expected)
      observed.push(actual)
      if (item.publish) {
        const confirm = dialog.getByRole('button', { name: '确认公开发布', exact: true })
        const title = dialog.getByRole('textbox', { name: '作品标题' })
        const description = dialog.getByRole('textbox', { name: '公开说明（必填）' })
        assert.equal(await title.inputValue(), '')
        assert.equal(await description.inputValue(), '')
        assert.equal(await confirm.isEnabled(), false)
        const count = publishes.length
        await title.fill(item.id)
        await description.fill('public gallery sample')
        await dialog.getByRole('button', { name: '准备发布预览' }).click()
        await dialog.getByAltText('待发布的生成图').waitFor()
        assert.equal(uploads, count)
        assert.equal(publishes.length, count)
        // A manually pasted display label isn't a model ID. Reject it
        // before uploading, then allow the corrected ID on this same preview.
        const model = dialog.getByRole('textbox', { name: '实际模型 ID' })
        await model.fill(display)
        await confirm.click()
        await dialog.getByRole('alert').filter({ hasText: '请填写有效的实际模型 ID' }).waitFor()
        assert.equal(uploads, count)
        assert.equal(publishes.length, count)
        blocked++
        await model.fill(actual)
        await confirm.click()
        await dialog.getByRole('link', { name: '打开画廊作品' }).waitFor()
        assert.equal(publishes.at(-1).model, item.expected)
        assert.equal(publishes.at(-1).title, item.id)
        assert.equal(publishes.at(-1).prompt, 'public gallery sample')
        assert(!JSON.stringify(publishes).includes('local gallery fixture prompt'))
      }
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
    }
    assert.equal(uploads, publishes.length)
    assert.deepEqual(errors, [])
    assert.deepEqual(observed, fixture.map(item => item.expected))
    assert.deepEqual(publishes.map(item => item.model), [expected, expected])
    assert.equal(blocked, 2)
    console.log('画廊实际模型 ID：' + fixture.map((item, i) => item.id + '=' + observed[i]).join('；'))
    console.log('模拟发布 model：' + (publishes.map(item => item.model).join('、') || '无') + '；字段校验拦截：' + blocked)
  } finally {
    if (browser) await browser.close()
    preview.kill()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
