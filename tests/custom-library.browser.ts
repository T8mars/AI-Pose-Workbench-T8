// Run with STUDIO_TEST_URL pointing at loopback. Two disposable tabs, synthetic rasters only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const origin = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816'
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  const problems: string[] = []
  context.setDefaultTimeout(8500)
  context.setDefaultNavigationTimeout(30000)
  context.on('page', (page: any) => page.on('pageerror', (e: Error) => problems.push(e.message)))
  await context.route('**/*', (route: any) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') {
      problems.push('Unexpected request: ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    if (url.pathname.startsWith('/data/')) return route.fulfill({ json: [] })
    return route.continue()
  })
  const a = await context.newPage(), b = await context.newPage()
  await a.goto(origin + '/fixture')
  const png = await a.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 48
    canvas.getContext('2d')!.fillRect(5, 5, 30, 30)
    const src = canvas.toDataURL()
    const face = { id: 'locked', source: 'upload', 标题: 'Primary', 发型名称: 'Primary', 分区: '自定义脸谱', 发长: '',
      检索: 'Primary', 宽: 48, 高: 48, 字节数: 180, 精选: false, 热门: false, 原图: src, 缩略图: src }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
      open.onerror = reject
      open.onsuccess = () => resolve(open.result)
    })
    localStorage.setItem('t8_photo_locks_v1', JSON.stringify({ portrait: true }))
    const tx = db.transaction('kv_store', 'readwrite')
    const store = tx.objectStore('kv_store')
    store.put([face, { ...face, id: 'hidden', 标题: 'Private', 发型名称: 'Private' }], 'pose_atlas_custom_faces_v1')
    store.put({ 'asset:hidden': true }, 't8_manual_privacy_marks_v1')
    store.put({ portrait: face, costume: null, pose: null }, 'pose_atlas_recipe_v3')
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = reject })
    db.close()
    return src.split(',')[1]
  })
  const file = (name: string) => ({ name: name + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  const upload = async (tab: any, files: any[]) => {
    await tab.locator('input[type=file][multiple]').setInputFiles(files)
    if (files.every(file => file.name === 'bad.png')) return
    const dialog = tab.getByRole('dialog', { name: '导入前核对' })
    await dialog.waitFor()
    const copies = dialog.getByLabel('仍保留重复副本')
    if (await copies.count()) await copies.check()
    await dialog.getByRole('button', { name: /^确认导入/ }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const button = (tab: any, name: string) => tab.getByRole('button', { name, exact: true })
  const faceTab = (tab: any) => tab.getByRole('button', { name: /^自定义脸谱 \([1-9]/ })
  await a.goto(origin + '/portraits')
  await b.goto(origin + '/portraits')
  await faceTab(a).click()
  const primary = a.locator('img[loading="lazy"][alt="Primary"]')
  await primary.waitFor()
  if (!await button(a, '自定义脸谱 (1)').count() || await a.getByRole('img', { name: 'Private' }).count()) {
    problems.push('Private face appears in safe grid or count')
  }
  await primary.click()
  const preview = a.getByRole('dialog', { name: 'Primary' })
  await preview.waitFor()
  if (!await button(a, '删除脸谱').isDisabled()) problems.push('Deletion enabled for locked selected face')
  else await preview.getByText(/请先在合成台解锁/).waitFor()
  await upload(b, [file('New face')])
  await b.getByRole('img', { name: 'New face', exact: true }).waitFor()
  const tabUpdated = await a.getByText('New face', { exact: true }).first().waitFor({ state: 'attached', timeout: 1600 }).then(() => true, () => false)
  if (!tabUpdated) {
    problems.push('Cross-tab upload missing')
    await a.evaluate(() => window.dispatchEvent(new Event('t8-personal-storage-changed')))
    await a.getByText('New face', { exact: true }).first().waitFor({ state: 'attached' })
  }
  if (!await preview.isVisible()) problems.push('An insertion changed the preview to a different face')
  await a.keyboard.press('Escape')
  await a.getByRole('dialog').waitFor({ state: 'hidden' })
  await a.getByRole('img', { name: 'New face', exact: true }).click()
  await a.getByRole('dialog', { name: 'New face' }).waitFor()
  await b.getByRole('img', { name: 'New face', exact: true }).click()
  b.once('dialog', (d: any) => d.accept())
  await button(b, '删除脸谱').click()
  await b.getByRole('dialog').waitFor({ state: 'hidden' })
  if (!await a.locator('img[alt="New face"]').first().waitFor({ state: 'detached', timeout: 2500 }).then(() => true, () => false)) {
    problems.push('Deleted face remains selectable in peer tab')
  }
  const ids = await a.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onsuccess = () => resolve(open.result)
    })
    const request = db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_custom_faces_v1')
    const result = await new Promise<string[]>(resolve => { request.onsuccess = () => resolve(request.result.map((item: any) => item.id)) })
    db.close()
    return result
  })
  assert.deepEqual(ids, ['locked', 'hidden'])

  await a.goto(origin + '/poses')
  await button(a, '自定义姿势 (0)').click()
  const search = a.getByRole('textbox', { name: '搜索自定义素材' })
  await search.fill('missing')
  const invalid = { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }
  await upload(a, [invalid])
  await a.getByRole('alert').filter({ hasText: 'bad.png' }).waitFor()
  assert.equal(await search.inputValue(), 'missing')
  await upload(a, [file('Entry Pose'), invalid])
  await button(a, '自定义姿势 (1)').waitFor()
  if (!await button(a, '预览 Entry Pose').count()) problems.push('Successful upload hidden by stale search')
  await search.fill('')
  await button(a, '预览 Entry Pose').click()
  await button(a, '加入配方').click()
  await button(a, '已选').waitFor()
  a.once('dialog', (d: any) => d.dismiss())
  await button(a, '删除素材').click()
  assert.equal(await button(a, '已选').getAttribute('aria-pressed'), 'true')
  a.once('dialog', (d: any) => d.accept())
  await button(a, '删除素材').click()
  await button(a, '自定义姿势 (0)').waitFor()
  await upload(a, [file('Hidden Pose')])
  await button(a, '自定义姿势 (1)').waitFor()
  await button(a, '标为私密').click()
  await button(a, '自定义姿势 (0)').waitFor()
  assert.equal(await button(a, '预览 Hidden Pose').count(), 0)
  assert.ok(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(problems, [])
  console.log('Custom library: safe counts + full storage, locked face, stable preview and peer add/remove, mixed upload search, selection/cancel/delete, mobile; zero API calls.')
} finally { await browser.close() }
