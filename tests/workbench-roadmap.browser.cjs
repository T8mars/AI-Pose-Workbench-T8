const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/X2sAAAAASUVORK5CYII='
const base = 'http://127.0.0.1:4194'

async function read(page, key) {
  return await page.evaluate(k => new Promise((resolve, reject) => {
    const open = indexedDB.open('pose_atlas_studio_db', 1)
    open.onerror = reject
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('kv_store').objectStore('kv_store').get(k)
      request.onerror = reject
      request.onsuccess = () => { db.close(); resolve(request.result) }
    }
  }), key)
}
async function main() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--strictPort', '--host', '127.0.0.1', '--port', '4194'], { windowsHide: true })
  let log = '', browser
  server.stdout.on('data', b => { log += b })
  server.stderr.on('data', b => { log += b })
  try {
    for (let i = 0; i < 50 && !log.includes('127.0.0.1:4194'); i++) {
      if (server.exitCode !== null) throw Error(log)
      await delay(200)
    }
    assert.match(log, /4194/)
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true })
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(8000)
    const errors = [], providerCalls = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.route('**/api/proxy', route => { providerCalls.push(route.request().url()); return route.abort() })
    await page.route('**/roadmap-fixture', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }))
    await page.goto(base + '/roadmap-fixture')
    await page.evaluate(async png => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('pose_atlas_studio_db', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
        open.onsuccess = () => resolve(open.result)
        open.onerror = reject
      })
      const recipe = { portrait: null, costume: null, pose: null, extraImages: [{ id: 'extra', name: 'fixture', url: png }] }
      const snapshot = {
        recipe, prompt: '', settings: { activeProvider: 'runninghub-cn', stylePreset: 'realistic', sendStitchedSheet: false },
        models: { 'runninghub-cn': { model: '2103914608196145154', customModel: '' } },
      }
      const item = { id: 'result-fixture', createdAt: 1, provider: 'runninghub-cn', model: 'Qwen fixture', imageUrl: png,
        prompt: '', recipeSummary: '测试记录', snapshot }
      const tx = db.transaction('kv_store', 'readwrite')
      const store = tx.objectStore('kv_store')
      store.put([item], 'pose_atlas_history_v3')
      store.put('当前手写草稿', 'pose_atlas_draft_prompt_v1')
      store.put({ paused: true, batches: [{ id: 'batch-fixture', createdAt: 1, snapshot, summary: 'fixture', paused: true,
        items: [{ id: 'job-fixture', status: 'unknown' }] }] }, 'pose_atlas_seedance_batch_v1')
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject })
      db.close()
    }, png)
    await page.goto(base + '/history')
    await page.getByRole('button', { name: '待处理任务', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: '待处理任务' })
    await drawer.getByText('回执未知：先核对渠道，不要重发').waitFor()
    assert.equal(await drawer.getByText('回执未知：先核对渠道，不要重发').count(), 1)
    await drawer.getByRole('link', { name: /核对原任务编号/ }).click()
    await page.waitForURL('**/studio?batch=batch-fixture&item=job-fixture#studio-batch-results')
    await page.locator('#studio-task-job-fixture').waitFor()
    await page.goto(base + '/history')
    await page.getByRole('button', { name: '保留成片', exact: true }).click()
    await page.getByRole('button', { name: '已保留成片', exact: true }).waitFor()
    assert.equal((await read(page, 'pose_atlas_history_v3'))[0].retained, true)
    await page.getByRole('button', { name: '查看生成记录：测试记录', exact: true }).click()
    await page.getByRole('button', { name: '恢复整套草稿', exact: true }).click()
    assert.equal(await read(page, 'pose_atlas_draft_prompt_v1'), '当前手写草稿')
    await page.getByRole('button', { name: '确认恢复整套草稿', exact: true }).click()
    await page.waitForURL('**/studio')
    assert.equal(await read(page, 'pose_atlas_draft_prompt_v1'), '')
    assert.equal((await read(page, 'pose_atlas_recipe_v3')).extraImages.length, 1)
    assert.equal((await read(page, 'pose_atlas_draft_options_v1')).activeProvider, 'runninghub-cn')
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: '撤销配方恢复', exact: true }).click()
    await page.getByText('已撤销配方恢复', { exact: true }).waitFor()
    assert.equal(await read(page, 'pose_atlas_draft_prompt_v1'), '当前手写草稿')
    await page.reload()
    await page.getByRole('button', { name: '待处理任务', exact: true }).click()
    await page.getByText('回执未知：先核对渠道，不要重发').waitFor()
    assert.equal((await read(page, 'pose_atlas_history_v3'))[0].retained, true)
    assert.deepEqual(providerCalls, [])
    assert.deepEqual(errors, [])
    console.log('Browser: pending deep link, unknown receipt preserved with zero API calls, retention, preview, restored empty prompt, atomic refs, and undo/reload passed.')
  } finally { if (browser) await browser.close(); server.kill() }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
