// Run against the local preview; providers and external traffic are blocked.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const base = process.env.STUDIO_TEST_URL
  assert.ok(base && /^http:\/\/127\.0\.0\.1:\d+$/.test(base))
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
    const pageErrors = []
    const providerRequests = []
    page.on('pageerror', error => pageErrors.push(String(error)))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== base) return route.abort()
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/comfy/')) {
        providerRequests.push(url.pathname)
        return route.abort()
      }
      return route.continue()
    })

    assert.equal((await page.goto(base + '/poses')).status(), 200)
    const search = page.getByPlaceholder(/搜索姿势名称/)
    await search.fill('踏台回望')
    if (process.env.EXPECTED_POSE === 'absent') {
      await page.getByText('没有找到匹配的姿势', { exact: true }).waitFor()
      console.log('/poses search 踏台回望: absent')
      return
    }
    const front = page.getByRole('img', { name: '踏台回望 · 正面', exact: true })
    await front.waitFor()
    assert.equal(await front.count(), 1)
    for (const url of ['front', 'high', 'low', 'side', 'diag']) {
      for (const [folder, ext] of [['img', 'png'], ['thumbs', 'jpg'], ['img/depth', 'webp'], ['thumbs/depth', 'webp']]) {
        const res = await page.request.get(base + '/assets/system-poses/' + folder + '/t8_step_turn_P080_' + url + '.' + ext)
        assert.equal(res.status(), 200)
        assert.match(res.headers()['content-type'], /^image\//)
      }
    }
    await front.click()
    const dialog = page.getByRole('dialog', { name: '踏台回望' })
    await dialog.waitFor()
    const hero = dialog.getByRole('img', { name: '踏台回望', exact: true })
    for (const [angle, id] of [['正面','front'],['俯视','high'],['仰视','low'],['侧面','side'],['斜侧','diag']]) {
      await dialog.getByAltText(angle, { exact: true }).click()
      await dialog.getByText('t8_step_turn_P080_' + id, { exact: true }).waitFor()
      assert.match(await hero.getAttribute('src'), new RegExp('_' + id + '\\.png$'))
      assert.deepEqual(await hero.evaluate(async image => { await image.decode(); return [image.naturalWidth, image.naturalHeight] }), [900, 1200])
    }
    async function download(label, file) {
      const [result] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('link', { name: label }).click()])
      assert.equal(result.suggestedFilename(), file)
      assert.equal(await result.failure(), null)
      assert.ok((await fs.stat(await result.path())).size > 0)
    }
    await download('下载 PNG', 't8_step_turn_P080_diag.png')
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(process.env.BROWSER_EVIDENCE, 'P080-in-built-in-gallery.png') })
    await dialog.getByRole('button', { name: '深度图', exact: true }).click()
    assert.match(await hero.getAttribute('src'), /\/img\/depth\/t8_step_turn_P080_diag\.webp$/)
    assert.deepEqual(await hero.evaluate(async image => { await image.decode(); return [image.naturalWidth, image.naturalHeight] }), [900, 1200])
    await download('下载深度图', 't8_step_turn_P080_diag_depth.webp')
    await dialog.getByRole('button', { name: /加入角色配方/ }).click()
    await dialog.getByRole('button', { name: /已在角色配方中/ }).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '自定义姿势 (0)', exact: true }).click()
    await page.getByText('暂无自定义素材', { exact: true }).waitFor()

    await page.goto(base + '/studio')
    await page.getByText('踏台回望 · 斜侧', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: '从图库选择', exact: true }).click()
    const picker = page.getByRole('dialog', { name: '从图库选择' })
    await picker.getByRole('tab', { name: '姿势', exact: true }).click()
    await picker.getByRole('textbox', { name: '搜索图库' }).fill('踏台回望')
    const choices = picker.locator('button[title="踏台回望"]')
    await choices.last().waitFor()
    assert.equal(await choices.count(), 5)
    const side = choices.filter({ hasText: '侧面' })
    await side.click()
    assert.equal(await side.getAttribute('aria-pressed'), 'true')
    await picker.getByRole('button', { name: '完成选图', exact: true }).click()
    await picker.waitFor({state:'hidden'})
    await page.getByText('踏台回望 · 侧面', { exact: true }).first().waitFor({timeout:3500})
    await page.reload()
    await page.getByText('踏台回望 · 侧面', { exact: true }).first().waitFor()
    const pose = await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const request = db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_recipe_v3')
        request.onsuccess = () => { db.close(); resolve(request.result.pose) }
        request.onerror = () => { db.close(); reject(request.error) }
      }
    }))
    assert.equal(pose.id, 't8_step_turn_P080_side')
    assert.equal(pose.source, undefined)
    assert.equal(pose.useDepth, true)
    assert.deepEqual(providerRequests, [])
    assert.deepEqual(pageErrors, [])
    console.log('/poses search 踏台回望: P080, 1 built-in group, 5 angles, 20 decoded or HTTP-served assets')
    console.log('PNG/WebP download, recipe and reload: passed; custom poses: 0; provider requests: 0')
  } finally {
    await browser.close()
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
