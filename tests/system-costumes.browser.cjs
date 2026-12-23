// Local regression, with separate disposable preference fixtures; never alters the user's browser or sends a generation request.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const base = process.env.STUDIO_TEST_URL
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
  const name = '梅酒红丝绒束腰迷你裙・黑色花卉蕾丝喇叭袖・尖头及膝靴・水滴坠颈链'
  const id = 'T8-SXY-LOCAL-001'
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const pageFor = async () => {
      const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
      await p.route('https://**/*', route => route.abort())
      return p
    }
    const search = p => p.getByPlaceholder(/^搜索服装款式/)
    const fresh = await pageFor()
    await fresh.goto(base + '/costumes')
    await search(fresh).fill('梅酒红')
    await fresh.getByText('没有找到匹配的服装穿搭', { exact: true }).waitFor()
    assert.equal(await fresh.getByRole('img', { name, exact: true }).count(), 0)
    await fresh.close()

    const existingPreference = await pageFor()
    // Only this isolated test session is unlocked; a legacy preference must
    // never unlock the fresh context above on a new startup.
    await existingPreference.addInitScript(() => sessionStorage.setItem('t8_privacy_unlock_session_v1', 'unlocked'))
    await existingPreference.goto(base + '/costumes')
    const lookup = search(existingPreference)
    await lookup.fill('梅酒红')
    const card = existingPreference.getByRole('img', { name, exact: true })
    await card.waitFor()
    assert.equal(await card.count(), 1)
    await lookup.fill(id.toLowerCase())
    await card.click()
    const dialog = existingPreference.getByRole('dialog', { name })
    const main = dialog.getByRole('img', { name, exact: true })
    assert.deepEqual(await main.evaluate(async image => { await image.decode(); return [image.naturalWidth, image.naturalHeight] }), [1366, 2048])
    await dialog.getByText('T8原创', { exact: false }).waitFor()
    const [download] = await Promise.all([
      existingPreference.waitForEvent('download'),
      dialog.getByRole('link', { name: '下载高清原图' }).click(),
    ])
    assert.equal(download.suggestedFilename(), id + '.webp')
    assert.equal(await download.failure(), null)
    await dialog.getByRole('button', { name: '加入角色配方', exact: true }).click()
    await dialog.getByRole('button', { name: '已在角色配方中（点击移除）', exact: true }).waitFor()
    await existingPreference.keyboard.press('Escape')
    const custom = existingPreference.getByRole('button', { name: '自定义服装 (0)', exact: true })
    await custom.click()
    await existingPreference.getByText('暂无自定义素材', { exact: true }).waitFor()
    await existingPreference.goto(base + '/studio')
    await existingPreference.locator('main').getByRole('img', { name, exact: true }).first().waitFor()
    console.log('Safe Mode fixture hides the entry. Existing display-preference fixture finds exactly 1 result by title fragment and ID; 1366x2048 preview, WebP download, recipe slot and empty custom library passed.')
  } finally { await browser.close() }
}

main().catch(e => { console.error(e); process.exitCode = 1 })
