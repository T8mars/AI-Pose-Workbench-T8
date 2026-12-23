// Isolated loopback app + local IndexedDB. No vendor or production profile.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const portraits = require('../src/api/maintainedAssets.json').portrait
const base = process.env.STUDIO_TEST_URL
const recipeKey = 'pose_atlas_recipe_v3'
const promptKey = 'pose_atlas_draft_prompt_v1'

async function main() {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 920 } })
    const unexpected = [], errors = []
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (/^(blob|data):/.test(url.protocol)) return route.continue()
      if (url.origin !== base) return route.abort()
      if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: '<title>Draft writer</title>' })
      if (/^\/(?:api|comfy)\//.test(url.pathname)) { unexpected.push(url.pathname); return route.abort() }
      if (url.pathname.startsWith('/data/')) return route.fulfill({ json: [] })
      return route.continue()
    })
    const writer = await context.newPage()
    await writer.goto(base + '/fixture')
    const record = (face, prompt) => writer.evaluate(async ({ face, prompt, recipeKey, promptKey }) => {
      const db = await new Promise((ok, bad) => {
        const open = indexedDB.open('pose_atlas_studio_db', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
        open.onsuccess = () => ok(open.result)
        open.onerror = () => bad(open.error)
      })
      try {
        const tx = db.transaction('kv_store', face ? 'readwrite' : 'readonly')
        const store = tx.objectStore('kv_store')
        if (face) {
          store.put({ portrait: face, costume: null, pose: null, extraImages: [] }, recipeKey)
          store.put(prompt, promptKey)
        }
        const a = store.get(recipeKey), b = store.get(promptKey)
        await new Promise((ok, bad) => { tx.oncomplete = ok; tx.onabort = tx.onerror = () => bad(tx.error) })
        return [a.result?.portrait?.id, b.result]
      } finally { db.close() }
    }, { face, prompt, recipeKey, promptKey })
    const previous = portraits[1], latest = portraits[2]
    await record(previous, 'previous')
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      const ready = new Promise(resolve => { window.finishStartup = () => resolve(false) })
      window.workbenchHealth = {
        takeFresh: () => { window.starting = true; return ready },
        status: async () => null, subscribe: () => () => {},
      }
    })
    await page.goto(base + '/portraits')
    await page.waitForFunction(() => window.starting)
    const choose = page.getByRole('button', { name: '加入配方', exact: true }).first()
    await choose.waitFor()
    if (await choose.isEnabled()) await choose.click()
    const earlySelection = await page.getByRole('button', { name: '已选', exact: true }).count()
    await record(latest, 'saved in second window')
    await page.evaluate(() => window.finishStartup())
    await page.getByRole('button', { name: '待处理任务', exact: true }).click()
    await page.getByText('暂无待处理任务', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '清空参考图', exact: true }).waitFor()
    // Let the immediate autosave transaction settle before the independent read.
    await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
    const afterStartup = await record()
    console.log(JSON.stringify({ earlySelection, afterStartup, unexpected, errors }))
    assert.equal(earlySelection, 0, 'never show a successful selection while the saved recipe can still replace it')
    assert.deepEqual(afterStartup, [latest.id, 'saved in second window'])
    await choose.click()
    const afterEdit = await record()
    assert.notEqual(afterEdit[0], latest.id)
    assert.ok(afterEdit[0])
    assert.equal(afterEdit[1], 'saved in second window')
    const broken = await context.newPage()
    broken.setDefaultTimeout(9000)
    broken.on('pageerror', error => errors.push(error.message))
    await broken.addInitScript(() => {
      const open = indexedDB.open.bind(indexedDB)
      indexedDB.open = (name, ...args) => {
        if (name === 'pose_atlas_studio_db') throw new DOMException('fixture','UnknownError')
        return open(name, ...args)
      }
    })
    await broken.goto(base + '/studio')
    await broken.getByRole('alert').filter({has: broken.getByRole('button',{name:'刷新数据'})}).waitFor()
    assert.equal(await broken.getByRole('button',{name:'生成角色图',exact:true}).count(),0)
    assert.deepEqual(await record(),afterEdit)
    console.log('Storage unavailable: recovery notice visible, no generation control, persisted pair unchanged.')
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
    console.log('Local changes accepted after startup, paired original prompt intact; vendor requests=0.')
  } finally { await browser.close() }
}
main().catch(error => { console.error(error); process.exitCode=1 })
