// Runs only against a test-started desktop instance; the final step stops it.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  try {
    const base = 'http://127.0.0.1:4173'
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
    const portrait = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/portrait-zh.json'), 'utf8')).find((item) => item.id === 'f71f980dde3')
    await page.addInitScript((portrait) => {
      localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({ providers: {
        seedance: { apiKey: 'validation-only-no-credential', model: 'zhenzhen-image-g-v2.6-lowprice' },
      } }))
      localStorage.setItem('pose_atlas_recipe_v3', JSON.stringify({ portrait, costume: null, pose: null }))
    }, portrait)
    let imageReads = 0
    let generationPosts = 0
    await page.route('**/' + portrait.原图, (route) => ++imageReads === 1 ? route.abort('failed') : route.continue())
    await page.route('**/api/proxy', (route) => {
      const target = new URL(route.request().headers()['x-target-url'])
      if (route.request().method() === 'POST' && target.pathname === '/v1/image/generations') {
        generationPosts++
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(base + '/studio')
    const stopButton = page.getByRole('button', { name: '终止服务', exact: true })
    await stopButton.waitFor()
    await page.getByRole('button', { name: '生成角色图', exact: true }).click()
    await page.getByText(/参考图上传失败.*HTTP 401/).waitFor()
    assert.equal(imageReads, 2, 'initial image read must be retried once')
    assert.equal(generationPosts, 0, 'an upload auth error must not create a generation')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await stopButton.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await stopButton.click()
    const [response] = await Promise.all([
      page.waitForResponse((reply) => reply.url() === base + '/__desktop/shutdown'),
      dialog.getByRole('button', { name: '终止服务' }).click(),
    ])
    assert.equal(response.status(), 202)
    await page.getByRole('button', { name: '服务已停止' }).waitFor()
    console.log('Desktop browser: read retry, real upload route returns 401 without creating a task, stop confirmation/cancel, mobile, and authenticated shutdown passed.')
  } finally { await browser.close() }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
