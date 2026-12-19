// Run with tsx, PLAYWRIGHT_MODULE and BROWSER_EXECUTABLE. Supply a loopback
// STUDIO_TEST_URL for preview, or run against a Vite build held in memory.
// Uses an isolated browser context, synthetic canvases and no provider credentials.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { unzipSync } from 'fflate'

const root = new URL(process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816')
assert.equal(root.hostname, '127.0.0.1')
const assets = new Map<string, string | Uint8Array>()
if (!process.env.STUDIO_TEST_URL) {
  const { build } = await import('vite')
  const outputs = await build({ logLevel: 'error', build: { write: false, copyPublicDir: false } })
  for (const bundle of [outputs].flat()) {
    if (!('output' in bundle)) continue
    for (const file of bundle.output) assets.set('/' + file.fileName, file.type === 'asset' ? file.source : file.code)
  }
  assert.ok(assets.has('/index.html'))
}
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 940 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const writes: string[] = [], errors: string[] = []
  page.on('pageerror', (e: Error) => errors.push(e.message))
  await page.route('**/*', (route: any) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== root.origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') {
      writes.push(req.method() + ' ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === '/photo-fixture') return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    if (assets.size) {
      const key = ['/history', '/studio'].includes(url.pathname) ? '/index.html' : url.pathname
      const content = assets.get(key)
      if (!content) return route.fulfill({ status: 404, body: 'Test fixture unavailable' })
      const contentType = key.endsWith('.js') ? 'text/javascript' : key.endsWith('.css') ? 'text/css' :
        key.endsWith('.html') ? 'text/html' : 'application/octet-stream'
      return route.fulfill({ contentType, body: typeof content === 'string' ? content : Buffer.from(content) })
    }
    return route.continue()
  })
  await page.goto(root.origin + '/photo-fixture')
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
      open.onerror = reject
      open.onsuccess = () => resolve(open.result)
    })
    const records = Array.from({ length: 17 }, (_, i) => {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 400
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = 'hsl(' + i * 55 + ',50%,55%)'
      ctx.fillRect(0, 0, 320, 400)
      ctx.fillStyle = '#183232'
      ctx.font = 'bold 64px sans-serif'
      ctx.fillText('0' + i, 110, 200)
      const imageUrl = canvas.toDataURL()
      const model = 'zhenzhen-image-gk-v2-edit'
      const snapshot = {
        recipe: { portrait: null, pose: null, costume: null, extraImages: [{ id: 'ref', name: 'extra', url: imageUrl }] },
        prompt: 'recipe ' + i, settings: { activeProvider: 'seedance', stylePreset: 'realistic', sendStitchedSheet: false },
        models: { seedance: { model, customModel: '' } },
      }
      return { id: 'fixture-' + i, privateLocal: i === 5, batchId: i === 4 ? undefined : i > 5 ? 'b' : 'a', imageUrl,
        model, provider: 'seedance', recipeSummary: '样张 ' + i, createdAt: i + 1, prompt: 'recipe ' + i, snapshot: i === 4 ? undefined : snapshot }
    })
    const tx = db.transaction('kv_store', 'readwrite')
    const store = tx.objectStore('kv_store')
    localStorage.setItem('t8_photo_locks_v1', JSON.stringify({ portrait: true }))
    store.put([{ id: 'protected', revision: 1, name: '草稿 A', updatedAt: 1, bytes: 100,
      draft: { recipe: { portrait: null, pose: null, costume: null, privateLocal: true },
        prompt: 'saved private text', options: { activeProvider: 'seedance', models: {}, seedance: {} } } }], 'pose_atlas_named_drafts_v1')
    store.put({ portrait: { id: 'locked', 标题: '原参考', 原图: records[0].imageUrl, 缩略图: records[0].imageUrl },
      pose: null, costume: null }, 'pose_atlas_recipe_v3')
    store.put(records, 'pose_atlas_history_v3')
    store.put('old draft', 'pose_atlas_draft_prompt_v1')
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = reject })
    db.close()
  })
  await page.goto(root.origin + '/history')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const survey = page.getByRole('dialog', { name: /整组选片/ })
  await button('整组选片 (16)').waitFor()
  assert.equal(await page.getByText('样张 5').count(), 0)
  await button('发送').first().click()
  const details = page.getByRole('dialog', { name: '生成记录详情' })
  await details.getByRole('combobox', { name: '放入位置' }).selectOption('portrait')
  page.once('dialog', (dialog: { dismiss(): Promise<void> }) => dialog.dismiss())
  await details.getByRole('button', { name: '发送到工作台' }).click()
  await details.getByText('已取消替换，原参考图未变。').waitFor()
  await page.keyboard.press('Escape')
  await page.goto(root.origin + '/history?focus=fixture-1')
  await details.waitFor()
  await page.keyboard.press('Escape')
  await page.waitForURL('**/history')
  await page.reload()
  await button('整组选片 (16)').waitFor()
  assert.equal(await details.count(), 0)
  await page.setViewportSize({ width: 390, height: 720 })
  await button('整组选片 (16)').click()
  await survey.getByRole('combobox', { name: '筛选选片标记' }).selectOption('pending')
  await survey.getByRole('combobox', { name: '每页张数' }).selectOption('8')
  const scroll = survey.locator('[data-current=true]').locator('../..')
  assert.ok(await scroll.evaluate((el: HTMLElement) => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0 }))
  await button('下一页').click()
  await survey.getByRole('img', { name: '#9 · 样张 9' }).waitFor()
  assert.equal(await scroll.evaluate((el: HTMLElement) => el.scrollTop), 0)
  await button('通过').click()
  await survey.locator('[data-current=true]').getByRole('img', { name: '#10 · 样张 10' }).waitFor()
  await scroll.evaluate((el: HTMLElement) => { el.scrollTop = el.scrollHeight })
  await button('上一页').click()
  await survey.getByRole('img', { name: '#1 · 样张 0' }).waitFor()
  assert.equal(await scroll.evaluate((el: HTMLElement) => el.scrollTop), 0)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1360, height: 940 })
  for (const i of [1, 4]) await page.getByRole('checkbox', { name: '勾选成片 · 样张 ' + i, exact: true }).check()
  await button('查看勾选 (2)').click()
  await survey.getByRole('img', { name: '#2 · 样张 4' }).waitFor()
  await page.keyboard.press('Escape')
  await button('清空勾选').click()
  await button('同批选片').first().click()
  await survey.getByRole('img').last().waitFor()
  assert.equal(await survey.getByRole('img').count(), 4)
  await button('需修正 · 脸部').click()
  await survey.locator('button[aria-pressed=true][aria-label="需修正 · 脸部"]').waitFor()
  await button('框选').click()
  const rect = await survey.getByRole('region').first().boundingBox()
  await page.mouse.move(rect.x + rect.width * 0.4, rect.y + rect.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * 0.6, rect.y + rect.height * 0.6)
  await page.mouse.up()
  await survey.locator('[data-survey-box]').waitFor()
  assert.ok(Number(await survey.getByRole('slider').inputValue()) > 1)
  const widths = await survey.getByRole('img').evaluateAll((imgs: HTMLImageElement[]) => imgs.map(img => img.clientWidth))
  assert.ok(widths.every((width: number) => width > rect.width))
  const second = survey.getByRole('region').nth(1)
  const bounds = await second.boundingBox()
  const panX = bounds.x + bounds.width / 2, panY = bounds.y + bounds.height / 2
  const before = await second.getByRole('img').boundingBox()
  await page.mouse.move(panX, panY)
  await page.mouse.down()
  await page.mouse.move(panX + 45, panY + 20, { steps: 5 })
  await page.mouse.up()
  const currentImage = survey.locator('[data-current=true] img')
  assert.ok((await second.getByRole('img').boundingBox()).x > before.x + 40)
  assert.equal(await currentImage.getAttribute('alt'), '#1 · 样张 0')
  await second.press('ArrowRight')
  assert.ok((await second.getByRole('img').boundingBox()).x < before.x + 20)
  assert.equal(await currentImage.getAttribute('alt'), '#1 · 样张 0')
  await second.click()
  assert.equal(await currentImage.getAttribute('alt'), '#2 · 样张 1')
  await button('框选').click()
  await page.mouse.move(panX, panY)
  await page.mouse.down()
  await page.mouse.move(panX + 50, panY + 35)
  await second.locator('[data-survey-box]').waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.ok(await survey.isVisible())
  assert.equal(await second.locator('[data-survey-box]').count(), 0)
  assert.equal(await button('框选').getAttribute('aria-pressed'), 'false')
  await button('框选').click()
  await survey.getByRole('combobox', { name: '每页张数' }).selectOption('2')
  assert.equal(await button('框选').getAttribute('aria-pressed'), 'false')
  await survey.getByRole('combobox', { name: '筛选选片标记' }).selectOption('pending')
  await survey.getByRole('combobox', { name: '筛选选片标记' }).selectOption('all')
  assert.equal(await currentImage.getAttribute('alt'), '#2 · 样张 1')
  await survey.getByRole('region').first().click()
  assert.equal(await currentImage.getAttribute('alt'), '#1 · 样张 0')
  await button('适应窗口').click()
  await button('放大标记框').click()
  assert.ok(Number(await survey.getByRole('slider').inputValue()) > 1)
  await button('保留成片').click()
  await button('已保留成片').waitFor()
  const [zip] = await Promise.all([page.waitForEvent('download'), button('下载本组保留图 (1)').click()])
  assert.deepEqual(Object.keys(unzipSync(await readFile(await zip.path()))), ['zzai-01.png'])
  await page.goto(root.origin + '/history?survey=a')
  await survey.locator('[data-survey-box]').waitFor()
  await survey.getByRole('combobox', { name: '筛选选片标记' }).selectOption('face')
  assert.equal(await survey.getByRole('img').count(), 1)
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await survey.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1))
  }
  await button('选这张续创').click()
  await button('只换姿势').click()
  assert.equal(await page.evaluate(() => sessionStorage.getItem('t8-photo-next')), null)
  await button('确认打开草稿 · 只换姿势').click()
  await page.waitForURL('**/studio')
  const director = page.getByRole('dialog', { name: '写真导演' })
  await director.waitFor()
  assert.equal(await director.getByRole('button', { name: '同装换姿', exact: true }).getAttribute('data-variant'), 'default')
  assert.equal(await page.evaluate(() => sessionStorage.getItem('t8-photo-next')), null)
  const state = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onsuccess = () => resolve(open.result)
    })
    const store = db.transaction('kv_store', 'readonly').objectStore('kv_store')
    const results = await Promise.all(['pose_atlas_draft_prompt_v1', 'pose_atlas_draft_undo_v1', 'pose_atlas_history_v3'].map(k =>
      new Promise(resolve => { const req = store.get(k); req.onsuccess = () => resolve(req.result) })))
    db.close()
    return results
  })
  assert.equal(state[0], 'recipe 0')
  assert.equal(state[1].prompt, 'old draft')
  assert.equal(state[1].recipe.portrait.id, 'locked')
  assert.equal(state[2].length, 17)
  await page.keyboard.press('Escape')
  await button('草稿架').click()
  const drafts = page.getByRole('dialog', { name: '草稿架' })
  const name = drafts.getByRole('textbox', { name: '草稿名称' })
  await name.fill(' 草稿 Ａ ')
  await button('保存当前草稿').click()
  await button('保存当前草稿').click()
  const hidden = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onsuccess = () => resolve(open.result)
    })
    const read = db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_named_drafts_v1')
    const row = await new Promise<any>(resolve => { read.onsuccess = () => resolve(read.result[0]) })
    db.close()
    return [row.revision, row.draft.prompt]
  })
  assert.deepEqual(hidden, [1, 'saved private text'])
  await drafts.getByRole('alert').waitFor()
  await name.fill('可见草稿')
  await button('保存当前草稿').click()
  await drafts.getByText('可见草稿', { exact: true }).waitFor()
  await name.fill('可见草稿')
  await button('保存当前草稿').click()
  await button('确认覆盖草稿').click()
  await drafts.getByText('可见草稿', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.goto(root.origin + '/history')
  await button('加入项目').first().click()
  const addProject = page.getByRole('dialog', { name: '把成片加入项目' })
  const projectName = addProject.getByRole('textbox', { name: '项目名称' })
  for (const project of ['测试项目甲', '测试项目乙']) {
    await projectName.fill(project)
    await button('新建项目').click()
    await addProject.locator('option:checked').filter({ hasText: project }).waitFor({ state: 'attached' })
  }
  await button('保存此成片').click()
  await addProject.waitFor({ state: 'hidden' })
  await button('项目成片架').click()
  const shelf = page.getByRole('dialog', { name: '项目成片架' })
  const search = shelf.getByRole('searchbox')
  await search.fill('另一项')
  await shelf.getByRole('combobox', { name: '选择项目' }).selectOption({ label: '测试项目乙' })
  assert.equal(await search.inputValue(), '')
  await button('查看项目选片：样张 0').click()
  await button('恢复项目配方').click()
  await button('确认恢复整套草稿').waitFor()
  await button('取消').click()
  assert.equal(page.url(), root.origin + '/history')
  await button('恢复项目配方').click()
  await button('确认恢复整套草稿').click()
  await page.waitForURL('**/studio')
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log('Survey passed: lock cancellation, deep-link close, private draft collision blocked, public overwrite confirmed, project switch/preview/cancel/restore, filtered mobile paging, custom selection, safe-mode exclusion, 4 linked crops, pointer/keyboard pan without retargeting, cancel mid-mark, filter anchor, mark refit, flags on reload, retained ZIP, draft handoff + undo, 0 API calls.')
} finally { await browser.close() }
