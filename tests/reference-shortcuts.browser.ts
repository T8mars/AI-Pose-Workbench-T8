// Synthetic gallery, disposable browser database, no uploads or external requests.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const origin = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816'
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const page = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 360, height: 800 } })
  const issues: string[] = []
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e: Error) => issues.push(e.message))
  const face = { id: 'QA-A17', 标题: '晴天', 发长: '短发', 发型名称: '中分', 检索: 'portrait', 缩略图: '/fixture', 原图: '/fixture' }
  await page.route('**/*', (route: any) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') {
      issues.push(url.pathname)
      return route.abort()
    }
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    if (url.pathname.startsWith('/data/')) return route.fulfill({ json: url.pathname === '/data/portrait-zh.json' ? [face] : [] })
    return route.continue()
  })
  await page.addInitScript(() => {
    localStorage.pose_atlas_api_config_v3 = JSON.stringify({ activeProvider: 'runninghub-cn' })
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      if (key === 't8_reference_shortcuts_v1' && (window as any).deny) throw Error('fixture read failure')
      return get.call(this, key)
    }
  })
  const storage = (count?: number) => page.evaluate(async (n?: number) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('pose_atlas_studio_db', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('kv_store')
      req.onsuccess = () => resolve(req.result)
      req.onerror = reject
    })
    const key = 't8_reference_shortcuts_v1'
    const tx = db.transaction('kv_store', n === undefined ? 'readonly' : 'readwrite')
    const store = tx.objectStore('kv_store')
    if (n !== undefined) store.put({ portrait: { starred: Array.from({ length: n }, (_, i) => ({ source: 'builtin', id: 'old-' + i })), recent: [] } }, key)
    const read = store.get(key)
    await new Promise<void>((ok, fail) => { tx.oncomplete = () => ok(); tx.onabort = fail })
    db.close()
    return read.result
  }, count)
  const b = (name: string, root = page) => root.getByRole('button', { name, exact: true })
  const dlg = page.getByRole('dialog', { name: '从图库选择' })
  const add = b('星标：晴天', dlg), remove = b('取消星标：晴天', dlg)
  await page.goto(origin + '/studio')
  await b('从图库选择').click()
  await dlg.getByLabel('搜索图库').fill('Ａ１７   中分')
  await add.waitFor()
  assert.equal(await dlg.locator('button[title]:has(img)').count(), 1)
  assert.equal(await dlg.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1), true)
  console.log('360px: fullwidth ID plus hairstyle matched one card, no horizontal overflow')
  await add.evaluate((el: HTMLElement) => { el.click(); el.click() })
  await remove.waitFor()
  await page.reload()
  await b('从图库选择').click()
  await b('我的星标', dlg).click()
  await remove.waitFor()
  assert.deepEqual((await storage()).portrait.starred, [{ id: face.id, source: 'builtin' }])
  console.log('double-click persisted exactly one star across reload, id and source only')
  await page.evaluate(() => { (window as any).deny = true; window.dispatchEvent(new Event('focus')) })
  await dlg.getByText('无法读取最近使用和星标。').waitFor()
  await page.evaluate(() => { (window as any).deny = false })
  await b('重试', dlg).click()
  await remove.waitFor()
  console.log('IndexedDB read failure followed by in-dialog recovery')
  const before = await storage(120)
  await page.reload()
  await b('从图库选择').click()
  async function choose(accept: boolean) {
    const response = new Promise<string>(resolve => page.once('dialog', async (d: any) => {
      if (accept) await d.accept()
      else await d.dismiss()
      resolve(d.message())
    }))
    await add.click()
    assert.match(await response, /120/)
  }
  await choose(false)
  assert.deepEqual(await storage(), before)
  await choose(true)
  await remove.waitFor()
  assert.deepEqual((await storage()).portrait.starred, [{ id: face.id, source: 'builtin' }, ...before.portrait.starred.slice(0, -1)])
  console.log('120/120: cancel preserved all; confirm dropped only oldest')
  await b('完成选图', dlg).click()
  await page.locator('#rh-serial-mode').click()
  await b('指定姿势').click()
  await b('从图库加入姿势').click()
  const seq = page.getByRole('dialog', { name: '从图库加入姿势' })
  const cards = seq.locator('button[title]:has(img)')
  await cards.first().click().catch(async (error: Error) => {
    console.error(issues.slice(0, 4), (await page.locator('body').innerText()).slice(-380))
    throw error
  })
  await seq.getByText('待加入 1 个姿势').waitFor()
  await cards.nth(1).click()
  await seq.getByText('待加入 2 个姿势').waitFor()
  assert.equal((await storage()).pose?.recent?.length??0,0)
  await b('完成选图',seq).click()
  await seq.waitFor({state:'hidden'})
  await b('从图库加入姿势').click()
  await b('最近用过', seq).click()
  await cards.nth(1).waitFor()
  const recent = (await storage()).pose.recent
  assert.equal(recent.length, 2)
  await cards.nth(1).click()
  await page.getByText('这个姿势和视图已加入队列。').first().waitFor()
  await seq.getByText('待加入 0 个姿势').waitFor()
  assert.deepEqual((await storage()).pose.recent, recent)
  assert.deepEqual(issues, [])
  console.log('rejected duplicate: 2 poses, recency order unchanged, no external request or page error')
} finally {
  await browser.close()
}
