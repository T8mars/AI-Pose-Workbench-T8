// Local production build only, isolated profile with synthetic data. No service calls.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const origin = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816'
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 375, height: 812 }, serviceWorkers: 'block' })
  const issues: string[] = []
  page.on('pageerror', (error: Error) => issues.push(error.message))
  page.setDefaultTimeout(6000)
  await page.route('**/*', (r: any) => {
    const u = new URL(r.request().url())
    if (u.origin !== origin || u.pathname.startsWith('/api/') || r.request().method() !== 'GET') {
      issues.push('Unexpected request ' + u.pathname)
      return r.abort()
    }
    if (u.pathname === '/fixture') return r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' })
    if (u.pathname.startsWith('/data/')) return r.fulfill({ json: [] })
    return r.continue()
  })
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      const tx = this.transaction
      if (key === 'pose_atlas_history_v3' && tx.mode === 'readwrite') {
        for (const event of ['complete', 'abort']) tx.addEventListener(event, () => { (window as any).lastWrite = true })
      }
      return get.call(this, key)
    }
    const real = window.fetch.bind(window)
    window.fetch = async (url, options) => {
      if ((window as any).delay && String(url).startsWith('data:image/')) {
        await new Promise(resolve => { (window as any).finish = resolve })
        ;(window as any).aborted = options?.signal?.aborted === true
      }
      return real(url, options)
    }
  })
  const database = (time?: number, notify = false) => page.evaluate(async ([createdAt, broadcast]: [number?, boolean?]) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('pose_atlas_studio_db', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('kv_store')
      req.onsuccess = () => resolve(req.result)
      req.onerror = reject
    })
    const key = 'pose_atlas_history_v3'
    const tx = db.transaction('kv_store', createdAt === undefined ? 'readonly' : 'readwrite')
    const store = tx.objectStore('kv_store')
    if (createdAt !== undefined) {
      const imageUrl = document.createElement('canvas').toDataURL()
      const first = { id: 'pack-same', imageUrl, createdAt, recipeSummary: createdAt === 1 ? '原图' : '新图',
        model: 'fixture', provider: 'seedance', prompt: 'fixture', retained: false,
        snapshot: { recipe: {}, settings: { activeProvider: 'seedance' }, models: {} } }
      store.put([first, { ...first, id: 'other', createdAt: 3, recipeSummary: '对照' }], key)
    }
    const history = store.get(key)
    const recipe = store.get('pose_atlas_recipe_v3')
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = reject })
    db.close()
    if (broadcast) {
      const channel = new BroadcastChannel(key)
      channel.postMessage(null)
      channel.close()
    }
    ;(window as any).lastWrite = false
    return { row: history.result.find((r: any) => r.id === 'pack-same'), extras: recipe.result?.extraImages?.length || 0 }
  }, [time, notify])
  const b = (name: string, root = page) => root.getByRole('button', { name, exact: true })
  const details = page.getByRole('dialog', { name: '生成记录详情' })
  const open = async (search = '', createdAt = 1) => {
    await page.goto(origin + '/fixture')
    await database(createdAt)
    await page.goto(origin + '/history' + search, { timeout: 30000 })
    if (search) await details.waitFor()
    else if (createdAt === 1) await b('查看生成记录：原图').waitFor()
  }
  for (const action of ['保留成片', '删除此记录']) {
    await open()
    const original = page.getByRole('listitem').filter({ has: b('查看生成记录：原图') })
    await database(2) // peer commit before its notification reaches this tab
    if (action === '删除此记录') page.once('dialog', (d: any) => d.accept())
    await b(action, original).click()
    await page.waitForFunction(() => (window as any).lastWrite)
    const { row } = await database()
    if (row?.createdAt !== 2 || row.retained) issues.push(action + ' modified replacement')
    const refreshed = await b('查看生成记录：新图').waitFor({ timeout: 2500 }).then(() => true, () => false)
    if (!refreshed) issues.push(action + ' failed to resync')
    console.log(action, 'replacement exists:', !!row, 'retained:', row?.retained, 'refreshed:', refreshed)
  }
  for (const linked of [false, true]) {
    await open(linked ? '?focus=pack-same' : '')
    if (!linked) await b('查看生成记录：原图').click()
    await b('恢复整套草稿', details).click()
    await database(2, true)
    await page.locator('button[aria-label="查看生成记录：新图"]').waitFor({ state: 'attached' })
    const stuck = await details.waitFor({ state: 'hidden', timeout: 2500 }).then(() => false, () => true)
    console.log('stale confirmation, deep link:', linked, 'still open:', stuck)
    if (stuck) issues.push('old confirmation attached to new image')
  }
  await open()
  await b('查看生成记录：原图').click()
  await b('恢复整套草稿', details).click()
  await page.evaluate(() => { (window as any).delay = true })
  await b('发送到工作台', details).click()
  await page.waitForFunction(() => !!(window as any).finish)
  const restoreActive = await b('确认恢复整套草稿', details).isEnabled()
  await page.keyboard.press('Escape')
  await page.evaluate(() => (window as any).finish())
  await page.waitForFunction(() => typeof (window as any).aborted === 'boolean')
  const cancelled = await page.evaluate(() => (window as any).aborted)
  const openAfterEscape = await details.isVisible()
  console.log('send in progress: restore active:', restoreActive, 'Escape aborted:', cancelled, 'still open:', openAfterEscape)
  if (restoreActive || !cancelled || openAfterEscape || (await database()).extras) issues.push('send and restore conflict')
  await open('', 1e16)
  const healthy = await b('查看生成记录：对照').waitFor({ timeout: 3000 }).then(() => true, () => false)
  console.log('invalid date leaves other entries usable:', healthy)
  if (!healthy) issues.push('date crashed list')
  else {
    await page.getByText('时间未知', { exact: true }).waitFor()
    await b('查看生成记录：对照').click()
    await b('发送到工作台', details).click()
    await details.getByText('已发送到工作台：附加参考', { exact: true }).waitFor()
    assert.ok(await details.evaluate((e: HTMLElement) => e.scrollWidth <= e.clientWidth + 1))
    await page.keyboard.press('Escape')
    await page.waitForFunction(async () => {
      const open = indexedDB.open('pose_atlas_studio_db')
      return new Promise<boolean>(resolve => {
        open.onsuccess = () => {
          const q = open.result.transaction('kv_store').objectStore('kv_store').get('pose_atlas_recipe_v3')
          q.onsuccess = () => { resolve(q.result?.extraImages?.length === 1); open.result.close() }
        }
      })
    })
    assert.equal((await database()).extras, 1)
    console.log('normal send: one reference, no overflow at 375px')
  }
  assert.deepEqual(issues, [])
} finally { await browser.close() }
