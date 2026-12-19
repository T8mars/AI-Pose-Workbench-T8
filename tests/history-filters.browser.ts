// Set STUDIO_TEST_URL to a running loopback preview. No build or provider requests.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { unzipSync } from 'fflate'

const root = new URL(process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816')
assert.equal(root.hostname, '127.0.0.1')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const problems: string[] = []
  page.on('pageerror', (e: Error) => problems.push(e.message))
  await page.route('**/*', (route: any) => {
    const url = new URL(route.request().url())
    if (url.origin !== root.origin || url.pathname.startsWith('/api/') || route.request().method() !== 'GET') {
      problems.push('Unexpected request: ' + url.pathname)
      return route.abort()
    }
    return url.pathname === '/history-fixture' ? route.fulfill({ contentType: 'text/html', body: '<html></html>' }) : route.continue()
  })
  await page.goto(root.origin + '/history-fixture')
  const fixture = await page.evaluate(async () => {
    const records = ['日落', '雪山', '山谷', '隐藏'].map((recipeSummary, index) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = ['orange', 'white', 'green', 'black'][index]
      ctx.fillRect(0, 0, 64, 64)
      return { id: 'work-pack:sample-' + index, recipeSummary, createdAt: 1000 + index,
        provider: 'seedance', model: 'Film-v1', imageUrl: canvas.toDataURL(), prompt: '暮色\n  长焦',
        privateLocal: index === 3, retained: index !== 2 }
    })
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
      open.onerror = reject
      open.onsuccess = () => resolve(open.result)
    })
    const tx = db.transaction('kv_store', 'readwrite')
    tx.objectStore('kv_store').put(records, 'pose_atlas_history_v3')
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = reject })
    db.close()
    return records
  })
  await page.goto(root.origin + '/history', { timeout: 30000 })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const check = (name: string) => page.getByRole('checkbox', { name: '勾选成片 · ' + name })
  const card = (name: string) => page.getByRole('listitem').filter({ has: check(name) })
  const query = page.getByRole('textbox', { name: '搜索历史记录' })
  const count = (n: number) => page.getByText('生成记录 (' + n + ')', { exact: true })
  await count(3).waitFor()
  assert.equal(await check('隐藏').count(), 0)
  await check('日落').check()
  await check('雪山').check()
  const width = (await query.boundingBox()).width
  if (width < 200) problems.push('390px search width: ' + width)
  await query.fill(' ＦＩＬＭ   长焦  日落 ')
  if (!await count(1).isVisible()) problems.push('No match for full-width model + prompt + recipe')
  await query.fill('日落')
  await count(1).waitFor()
  await page.getByRole('button', { name: /^查看勾选/ }).click()
  const survey = page.getByRole('dialog', { name: /整组选片/ })
  await survey.getByRole('img').first().waitFor()
  const [zip] = await Promise.all([page.waitForEvent('download'), survey.getByRole('button', { name: /^下载本组保留图/ }).click()])
  const files = Object.values(unzipSync(await readFile(await zip.path())))
  assert.deepEqual(Buffer.from(files[0]), Buffer.from(fixture[0].imageUrl.split(',')[1], 'base64'))
  if (files.length !== 1) problems.push('Filtered ZIP included hidden photos: ' + files.length)
  await page.keyboard.press('Escape')
  await query.fill('山谷')
  await button('查看勾选 (0)').waitFor()
  assert.ok(await button('查看勾选 (0)').isDisabled())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('重置筛选').click()
  await count(3).waitFor()
  assert.ok(await check('雪山').isChecked())
  await button('清空勾选').click()
  await page.setViewportSize({ width: 1280, height: 860 })
  await button('只看已保留').click()
  await count(2).waitFor()
  await card('雪山').getByRole('button', { name: '已保留成片' }).click()
  await count(1).waitFor()
  await card('日落').getByRole('button', { name: '已保留成片' }).click()
  await count(0).waitFor()
  if (await page.getByText('暂无生成记录', { exact: true }).isVisible()) problems.push('Retained filter incorrectly says history is empty')
  assert.ok(await page.getByText('没有匹配的历史记录', { exact: true }).isVisible())
  await button('重置筛选').click()
  assert.equal(await button('只看已保留').getAttribute('aria-pressed'), 'false')
  await count(3).waitFor()
  await card('雪山').getByRole('button', { name: '保留成片', exact: true }).click()
  await card('雪山').getByRole('button', { name: '已保留成片' }).waitFor()
  await check('雪山').check()
  await card('雪山').getByRole('button', { name: '加入成片对比' }).click()
  const remove = card('雪山').getByRole('button', { name: '删除此记录' })
  page.once('dialog', (d: any) => d.dismiss())
  await remove.click()
  assert.ok(await check('雪山').isChecked())
  page.once('dialog', (d: any) => d.accept())
  await remove.click()
  await count(2).waitFor()
  assert.equal(await button('清空勾选').count(), 0)
  assert.equal(await button('清空对比选择').count(), 0)
  // Work pack IDs come from the manifest. Simulate a second tab reimporting it.
  await page.evaluate(async (row: typeof fixture[number]) => {
    const key = 'pose_atlas_history_v3'
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onsuccess = () => resolve(open.result)
    })
    const tx = db.transaction('kv_store', 'readwrite')
    const store = tx.objectStore('kv_store')
    const read = store.get(key)
    read.onsuccess = () => store.put([{ ...row, createdAt: 2000, retained: false }, ...read.result], key)
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = reject })
    db.close()
    const bus = new BroadcastChannel(key)
    bus.postMessage(null)
    bus.close()
  }, fixture[1])
  await count(3).waitFor()
  if (await check('雪山').isChecked() || await button('清空对比选择').count()) problems.push('Re-imported work inherited deleted selections')
  assert.deepEqual(problems, [])
  console.log('History: mobile search width=' + width + ', mixed keywords, scoped ZIP with original bytes, retained filter, cancel/delete + same-ID reimport, 0 API calls.')
} finally { await browser.close() }
