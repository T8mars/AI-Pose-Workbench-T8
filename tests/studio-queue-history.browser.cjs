// Local browser regression. No real API requests.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.addInitScript(() => {
      if (!localStorage.getItem('pose_atlas_api_config_v3')) {
        localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({
          providers: { seedance: { apiKey: 'browser-test-only', model: 'zhenzhen-image-gk-v2-edit' } },
        }))
      }
    })
    const base = process.env.STUDIO_TEST_URL
    await page.goto(base + '/studio')
    const [ref, result] = await page.evaluate(() => ['#126ce7', '#ef7012'].map((color) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 128
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL()
    }))
    const png = (url) => Buffer.from(url.split(',')[1], 'base64')
    const file = (name) => ({ name, mimeType: 'image/png', buffer: png(ref) })
    const resultUrl = 'https://media.seedance.nz/test-result.png'
    const posts = [], active = new Set()
    let release = false, peak = 0, uploads = 0
    await page.route('**/api/proxy', async (route) => {
      const request = route.request()
      const url = new URL(request.headers()['x-target-url'])
      if (url.href === resultUrl) return route.fulfill({ body: png(result), contentType: 'image/png' })
      assert.equal(url.origin, 'https://www.zzai.app')
      if (url.pathname === '/v1/files/upload') {
        return route.fulfill({ json: { url: 'https://media.seedance.nz/reference-' + (++uploads) + '.png' } })
      }
      if (request.method() === 'POST') {
        assert.equal(url.pathname, '/v1/image/generations')
        const { model, prompt, images } = request.postDataJSON()
        posts.push({ model, prompt, references: images.length })
        const id = 'test-' + posts.length
        active.add(id)
        peak = Math.max(peak, active.size)
        return route.fulfill({ json: { task_id: id } })
      }
      if (!release) return route.fulfill({ json: { data: { status: 'QUEUED' } } })
      active.delete(url.pathname.split('/').at(-1))
      return route.fulfill({ json: { data: { status: 'SUCCESS', result_url: resultUrl } } })
    })
    await page.goto(base + '/portraits')
    await page.getByRole('button', { name: '上传脸谱' }).waitFor()
    await page.locator('input[type=file][multiple]').setInputFiles(file('Queue Face.png'))
    await page.getByRole('button', { name: '确认导入 (1)' }).click()
    await page.getByAltText('Queue Face', { exact: true }).waitFor()
    await page.getByRole('button', { name: '加入配方', exact: true }).click()
    await page.locator('a[href="/studio"]').first().click()
    await page.getByText('Queue Face', { exact: true }).first().waitFor()
    const count = page.getByRole('group', { name: '出图数量' })
    const studio = page.getByRole('main')
    const promptA = 'Batch A: transform the blue square.'
    const promptB = 'Batch B: compose a new square.'
    await page.locator('textarea').fill(promptA)
    await count.getByRole('button', { name: '4', exact: true }).click()
    await page.getByRole('button', { name: '核对 4 个任务', exact: true }).click()
    await page.getByRole('button', { name: '确认提交 4 项', exact: true }).click()
    await page.getByText('运行 4 · 待提交 0', { exact: true }).waitFor()

    const model = page.getByRole('combobox').filter({ hasText: 'zhenzhen-image-gk-v2-edit' })
    await model.click()
    await page.getByRole('option', { name: 'mai-image-2-7-flash', exact: true }).click()
    await page.locator('input[type=file][multiple]').setInputFiles(file('Queue Extra.png'))
    await page.getByAltText('Queue Extra', { exact: true }).waitFor()
    await page.locator('textarea').fill(promptB)
    await count.getByRole('button', { name: '2', exact: true }).click()
    await page.getByRole('button', { name: '核对 2 个任务', exact: true }).click()
    await page.getByRole('button', { name: '确认提交 2 项', exact: true }).click()
    await page.getByText('运行 6 · 待提交 0', { exact: true }).waitFor()
    await page.getByRole('button', { name: '批次 2 0/2' }).waitFor()
    // The scheduler marks items as submitting before the mocked API sees each POST.
    await page.waitForFunction(() => [...document.querySelectorAll('ol li')].filter((item) => item.textContent.includes('生成中…')).length === 2)
    assert.equal(posts.length, 6)

    await page.getByRole('button', { name: '从图库选择' }).click()
    const picker = page.getByRole('dialog', { name: '从图库选择' })
    await picker.getByRole('tab', { name: '服装' }).click()
    await picker.locator('button[title][aria-pressed]').first().click()
    await picker.getByRole('tab', { name: '姿势' }).click()
    await picker.locator('button[title][aria-pressed]').first().click()
    await picker.getByText('已选参考 3/3', { exact: true }).waitFor()
    await picker.getByRole('button', { name: '完成选图', exact: true }).click()
    assert.equal(page.url(), base + '/studio')
    assert.equal(await page.locator('textarea').inputValue(), promptB)
    assert.equal(posts.length, 6, 'picking references must not submit another job')
    await studio.getByRole('link', { name: '历史记录', exact: true }).click()
    await page.waitForURL('**/history')
    release = true
    await page.getByText('生成记录 (6)', { exact: true }).waitFor()
    assert.deepEqual(posts, [
      ...Array(4).fill({ model: 'zhenzhen-image-gk-v2-edit', prompt: promptA, references: 1 }),
      ...Array(2).fill({ model: 'mai-image-2-7-flash', prompt: promptB, references: 2 }),
    ])
    assert.equal(uploads, 3, 'reference uploads are shared within each batch')
    assert.equal(peak, 6, 'both batches submit in full before any result is released')
    await page.getByRole('textbox', { name: '搜索历史记录' }).fill(promptB)
    await page.getByText('生成记录 (2)', { exact: true }).waitFor()
    await page.getByRole('button', { name: '发送', exact: true }).first().click()
    const details = page.getByRole('dialog', { name: '生成记录详情' })
    const destination = details.getByRole('combobox', { name: '放入位置' })
    const send = details.getByRole('button', { name: '发送到工作台' })
    await details.getByRole('button', { name: '人像 · Queue Face' }).click()
    await destination.selectOption('costume')
    await send.click()
    await page.getByText('已发送到工作台：服装', { exact: true }).waitFor()
    await details.getByRole('button', { name: '生成结果', exact: true }).click()
    await destination.selectOption('pose')
    await send.click()
    await page.getByText('已发送到工作台：姿势', { exact: true }).waitFor()
    assert.equal(posts.length, 6, 'reusing a history image must not submit a new job')
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'history-desktop.png') })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: process.env.BROWSER_EVIDENCE && path.join(process.env.BROWSER_EVIDENCE, 'history-mobile.png'), animations: 'disabled' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const bounds = await details.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds))
    assert.equal(await details.evaluate((element) => element.scrollWidth <= element.clientWidth), true)
    await page.keyboard.press('Escape')
    await page.reload()
    await page.getByText('生成记录 (6)', { exact: true }).waitFor()
    const recipe = await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const request = db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_recipe_v3')
        request.onsuccess = () => { db.close(); resolve(request.result) }
        request.onerror = () => { db.close(); reject(request.error) }
      }
    }))
    assert.equal(recipe.portrait.标题, 'Queue Face')
    assert.equal(recipe.costume.原图, ref)
    assert.equal(recipe.pose.原图, result)
    await page.goto(base + '/studio')
    await page.getByRole('button', { name: '批次 1 4/4' }).click()
    await page.getByText('已完成 4/4', { exact: true }).waitFor()
    await page.getByRole('button', { name: '批次 2 2/2' }).click()
    await page.getByText('已完成 2/2', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    console.log('Browser: overlapping batches, independent snapshots, in-page gallery selection and persistent slot reuse passed.')
  } finally { await browser.close() }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
