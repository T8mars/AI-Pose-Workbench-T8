// Run against the local Vite server. Uploads use synthetic PNGs and never call a provider.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
    const errors = []
    const requests = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.route('**/api/proxy', (route) => { requests.push(route.request().url()); return route.abort() })
    const base = process.env.STUDIO_TEST_URL
    await page.goto(base + '/costumes')
    const buffer = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 96
      canvas.height = 128
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#de8852'
      ctx.fillRect(12, 16, 72, 96)
      return canvas.toDataURL().split(',')[1]
    }), 'base64')
    const image = (name) => ({ name: name + '.png', mimeType: 'image/png', buffer })
    const count = (label, total) => page.getByRole('button', { name: label + ' (' + total + ')', exact: true })
    const bySection = (label) => page.getByRole('region', { name: label, exact: true })
    const positions = () => page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const request = db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_recipe_v3')
        request.onsuccess = () => { const value = request.result; db.close(); resolve(value) }
        request.onerror = () => { db.close(); reject(request.error) }
      }
    }))

    await count('自定义服装', 0).click()
    await page.getByText('暂无自定义素材', { exact: true }).waitFor()
    await page.getByRole('button', { name: '上传服装', exact: true }).waitFor()
    await page.locator('input[type=file][multiple]').setInputFiles([
      image('Studio Outfit'), { name: 'Invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') },
    ])
    await page.getByRole('button', { name: '确认导入 (1)' }).click()
    await count('自定义服装', 1).waitFor()
    await page.getByRole('alert').filter({ hasText: 'Invalid.png' }).waitFor()
    const customCostume = bySection('自定义服装')
    await customCostume.getByRole('textbox', { name: '搜索自定义素材' }).fill('NOT-PRESENT')
    await page.getByText('未找到匹配的自定义素材', { exact: true }).waitFor()
    await customCostume.getByRole('textbox', { name: '搜索自定义素材' }).fill('outfit')
    await customCostume.getByRole('button', { name: '加入配方' }).click()
    await customCostume.getByRole('button', { name: '已选' }).waitFor()
    await page.goto(base + '/poses')
    await page.getByRole('button', { name: '深度图 (Depth)', exact: true }).click()
    await page.locator('input[type=file][multiple]').setInputFiles([image('Standing'), image('Turning')])
    await page.getByLabel('仍保留重复副本').check()
    await page.getByRole('button', { name: '确认导入 (2)' }).click()
    await count('自定义姿势', 2).waitFor()
    assert.equal(await page.getByRole('button', { name: '深度图 (Depth)', exact: true }).count(), 0)
    const customPose = bySection('自定义姿势')
    await customPose.getByRole('button', { name: '预览 Standing' }).click()
    const dialog = page.getByRole('dialog', { name: 'Standing' })
    await dialog.getByRole('img', { name: 'Standing', exact: true }).evaluate((img) => img.decode())
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('link', { name: '下载高清原图' }).click()])
    assert.equal(download.suggestedFilename(), 'Standing.png')
    await dialog.getByRole('button', { name: '加入配方' }).click()
    await dialog.getByRole('button', { name: '已选' }).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.goto(base + '/studio')
    await page.getByText('Standing', { exact: true }).first().waitFor()
    await page.getByText('Studio Outfit', { exact: true }).first().waitFor()
    const saved = await positions()
    assert.equal(saved.costume.分类, '自定义服装')
    assert.equal(saved.pose.体系, '自定义姿势')
    assert.equal(saved.pose.useDepth, false)
    assert.match(saved.pose.原图, /^data:image\/png;base64,/)

    await page.goto(base + '/poses')
    await count('自定义姿势', 2).click()
    assert.equal(await customPose.getByRole('button', { name: '已选' }).count(), 1)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'custom-poses-mobile.png'), fullPage: true })
    await customPose.getByRole('button', { name: '预览 Standing' }).click()
    page.once('dialog', (confirmation) => confirmation.accept())
    await dialog.getByRole('button', { name: '删除素材' }).click()
    await count('自定义姿势', 1).waitFor()
    const afterDelete = await positions()
    assert.equal(afterDelete.pose, null)
    assert.equal(afterDelete.costume.服装名称, 'Studio Outfit')
    await page.reload()
    await count('自定义姿势', 1).waitFor()
    await page.goto(base + '/costumes')
    await count('自定义服装', 1).click()
    await customCostume.getByRole('button', { name: '已选' }).waitFor()
    await page.setViewportSize({ width: 1440, height: 1000 })
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'custom-outfits-desktop.png'), fullPage: true })
    await page.getByRole('button', { name: '内置图库', exact: true }).click()
    await page.getByRole('combobox', { name: '服装来源' }).waitFor()
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [])
    console.log('Browser: upload (including a rejected file), search, preview, PNG download, recipe selection, reload, safe custom pose original, deletion, mobile, and built-in library passed.')
  } finally { await browser.close() }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
