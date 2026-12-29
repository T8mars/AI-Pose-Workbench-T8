// Run against the local Vite server using Playwright; all upstream calls are mocked.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { unzipSync } = require('fflate')
const { chromium } = require(path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  const base = process.env.STUDIO_TEST_URL
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, locale: 'zh-CN' })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.addInitScript(() => {
      if (!localStorage.getItem('pose_atlas_api_config_v3')) localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({
        providers: { seedance: { apiKey: 'browser-test-only', baseUrl: 'https://api.seedance.nz' } },
      }))
    })
    await page.goto(base + '/settings')
    await page.locator('input[value="https://www.zzai.app"]').waitFor()
    const b64 = await page.evaluate(() => {
      const image = document.createElement('canvas')
      image.width = image.height = 128
      const context = image.getContext('2d')
      context.fillStyle = '#5784c3'
      context.fillRect(0, 0, 128, 128)
      return image.toDataURL().split(',')[1]
    })
    const png = Buffer.from(b64, 'base64')
    const targetImage = 'https://media.seedance.nz/test-result.png'
    let uploads = 0, posts = 0, peak = 0, release = false
    const active = new Set()
    const prompts = []
    await page.route('**/api/proxy', async (route) => {
      const request = route.request()
      const target = request.headers()['x-target-url']
      if (target === targetImage) {
        assert.equal(request.headers().authorization, undefined)
        return route.fulfill({ body: png, contentType: 'image/png' })
      }
      assert.equal(new URL(target).origin, 'https://www.zzai.app')
      assert.equal(request.headers().authorization, 'Bearer browser-test-only')
      if (target.endsWith('/v1/files/upload')) {
        uploads++
        return route.fulfill({ json: { url: 'https://media.seedance.nz/test-reference.png' } })
      }
      if (request.method() === 'POST') {
        assert.equal(new URL(target).pathname, '/v1/image/generations')
        const body = request.postDataJSON()
        assert.equal(body.n, 1)
        assert.equal(body.images.length, 1)
        prompts.push(body.prompt)
        const task = ++posts
        active.add(task)
        peak = Math.max(peak, active.size)
        if (task === 6) return route.fulfill({ status: 502, json: { error: { message: 'Submit response was lost' } } })
        return route.fulfill({ json: { task_id: `test-${task}` } })
      }
      const n = Number(target.split('test-')[1])
      if (!release) return route.fulfill({ json: { data: { status: 'IN_PROGRESS' } } })
      active.delete(n)
      return route.fulfill({ json: { data: n === 2 ? { status: 'FAILURE', fail_reason: 'Mock failure' }
        : { status: 'SUCCESS', result_url: targetImage } } })
    })
    await page.goto(base + '/portraits')
    await page.getByRole('button', { name: '上传脸谱' }).waitFor()
    await page.locator('input[type=file][multiple]').setInputFiles({ name: 'Local Test Face.png', mimeType: 'image/png', buffer: png })
    await page.getByRole('button', { name: '确认导入 (1)' }).click()
    await page.getByAltText('Local Test Face', { exact: true }).waitFor()
    await page.reload()
    await page.getByRole('button', { name: /^自定义脸谱 \(1\)$/ }).click()
    await page.getByRole('button', { name: '加入配方', exact: true }).click()

    await page.locator('a[href="/studio"]').first().click()
    await page.getByText('Local Test Face', { exact: true }).first().waitFor()
    const prompt = 'Render a blue square in a pale studio.'
    await page.locator('textarea').fill(prompt)
    await page.getByRole('group', { name: '出图数量' }).getByRole('button', { name: '4', exact: true }).click()
    await page.getByRole('button', { name: '核对 4 个任务', exact: true }).click()
    await page.getByRole('button', { name: '确认提交 4 项', exact: true }).click()
    await page.waitForFunction(() => {
      const items = [...document.querySelectorAll('ol > li')]
      return items.filter((item) => item.textContent.includes('生成中…')).length === 4
    })
    assert.equal(posts, 4)
    assert.equal(uploads, 1)
    await page.locator('textarea').fill('Do not put this current draft into the batch.')
    release = true
    await page.reload()
    await page.getByText('已完成 3/4', { exact: true }).waitFor()
    assert.equal(posts, 4, 'reload must only poll original task ids')
    assert.equal(await page.getByRole('img', { name: /^生成结果 \d/ }).count(), 3)
    assert.equal(await page.getByText('生成失败', { exact: true }).count(), 1)
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await page.getByText('已完成 4/4', { exact: true }).waitFor()
    assert.equal(peak, 4)
    assert.equal(posts, 5)
    assert.deepEqual(prompts, Array(5).fill(prompt))
    assert.equal(await page.getByRole('img', { name: /^生成结果 \d/ }).count(), 4)
    assert.equal(await page.getByRole('link', { name: '下载图片' }).count(), 4)
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载整批' }).click()])
    const archive = unzipSync(await fs.readFile(await download.path()))
    assert.deepEqual(Object.keys(archive).sort(), ['zzai-01.png', 'zzai-02.png', 'zzai-03.png', 'zzai-04.png'])
    for (const entry of Object.values(archive)) assert.deepEqual(Buffer.from(entry), png)
    await page.reload()
    await page.getByText('已完成 4/4', { exact: true }).waitFor()
    // A completed task is not a decoded thumbnail: it is attached only after
    // the card enters the lazy viewport. Still require real pixels after reload.
    const savedFourth = page.getByRole('img', { name: '生成结果 4' })
    await savedFourth.scrollIntoViewIfNeeded()
    await page.waitForFunction(() => {
      const image = document.querySelector('img[alt="生成结果 4"]')
      return image?.complete && image.naturalWidth > 0
    }, null, { timeout: 6500 })
    await savedFourth.evaluate((image) => image.decode())
    assert.equal(posts, 5)
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'batch-desktop.png'), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'mobile page overflows')
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'batch-mobile.png'), fullPage: true })
    await page.getByRole('button', { name: '放大生成结果' }).first().click()
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '生成角色图', exact: true }).click()
    await page.getByRole('textbox', { name: '已确认的任务编号' }).waitFor()
    assert.equal(posts, 6)
    await page.reload()
    await page.getByRole('textbox', { name: '已确认的任务编号' }).fill('test-6')
    await page.getByRole('button', { name: '按编号恢复（只查询）' }).click()
    await page.getByText('已完成 1/1', { exact: true }).waitFor()
    assert.equal(posts, 6, 'ambiguous POST must not be automatically replayed')
    await page.goto(base + '/portraits')
    await page.getByRole('button', { name: /^自定义脸谱 \(1\)$/ }).click()
    await page.locator('img[loading="lazy"]').and(page.getByAltText('Local Test Face', { exact: true })).click()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: '删除脸谱' }).click()
    await page.getByText('暂无自定义脸谱').waitFor()
    await page.reload()
    await page.getByRole('button', { name: /^自定义脸谱 \(0\)$/ }).waitFor()
    assert.deepEqual(errors, [])
    console.log('Browser: new URL, custom references, one upload per batch, four simultaneous jobs, failure and reload recovery, ZIP and mobile passed.')
  } finally { await browser.close() }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
