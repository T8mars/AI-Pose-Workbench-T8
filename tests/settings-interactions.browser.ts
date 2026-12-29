// Loopback only. Disposable settings fixture with no credentials; no provider traffic.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const origin = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816'
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
try {
  const page = await browser.newPage({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(9000)
  const issues: string[] = [], probes: string[] = []
  page.on('pageerror', (error: Error) => issues.push(error.message))
  await page.addInitScript(() => {
    const key = 'pose_atlas_api_config_v3'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      activeProvider: 'gpt', imagePassMode: 'retired', comfyuiParams: { configVersion: 3 },
      providers: { gpt: { baseUrl: 'https://fixture.invalid/v1', model: 'custom', customModel: '' },
        pixai: { baseUrl: 'https://retired.invalid' }, comfyui: { baseUrl: '/comfy' } },
    }))
  })
  await page.route('**/*', (route: any) => {
    const req = route.request(), url = new URL(req.url())
    if (url.origin !== origin || req.method() !== 'GET') { issues.push('unexpected external request or write'); return route.abort() }
    if (url.pathname.startsWith('/comfy')) {
      probes.push(url.pathname)
      return route.fulfill({ json: { system: { comfyui_version: 'fixture' } } })
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/data/')) return route.fulfill({status:404,json:{}})
    return route.continue()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const channel = (name: RegExp) => page.getByRole('button', { name }).first()
  const gpt = channel(/^OpenAI GPT Image/), comfy = channel(/^本地 ComfyUI/)
  const base = page.locator('#provider-base-url'), port = page.locator('#comfy-listen-port')
  const current = () => page.evaluate(() => document.activeElement?.id)
  const save = button('保存并应用到合成台')
  await page.goto(origin + '/settings', { timeout: 30000 })
  await gpt.waitFor()
  if (!(await page.locator('#provider-image-mode').innerText()).includes('URL')) issues.push('Stale transfer mode renders blank')
  await base.press('Enter')
  if (await current() !== 'provider-custom-model') issues.push('Enter does not validate the model field')
  await page.locator('#provider-custom-model').fill('fixture-v1')
  await button('显示 API Key').click()
  await save.click()
  if (await page.locator('#provider-api-key').getAttribute('type') !== 'password') issues.push('Explicit save did not restore masking')
  await base.fill('not a URL')
  await save.click()
  if (await current() !== 'provider-base-url' || await base.getAttribute('aria-invalid') !== 'true') issues.push('Invalid address accepted')
  const stored = await page.evaluate(() => JSON.parse(localStorage.pose_atlas_api_config_v3).providers.gpt.baseUrl)
  if (stored !== 'https://fixture.invalid/v1') issues.push('Invalid input overwrote last usable address')
  await base.fill('https://fixture.invalid/v1')
  await channel(/^PixAI/).click()
  if (await base.inputValue() !== 'https://api.pixai.art') issues.push('Disabled PixAI field retained unsupported endpoint')
  await comfy.click()
  await port.fill('8304')
  await gpt.click()
  await comfy.click()
  if (await port.inputValue() !== '8304') issues.push('Provider round trip lost listener draft')
  await port.fill('8304')
  await button('自动识别').click()
  await page.waitForTimeout(300)
  if (!probes.includes('/comfy/port/8304/system_stats') || await port.inputValue() !== '8304') issues.push('Detection used old port')
  await port.fill('65536')
  const before = probes.length
  await button('自动识别').click()
  await page.waitForTimeout(200)
  if (before !== probes.length || await port.inputValue() !== '65536') issues.push('Invalid port triggered stale probe')
  await port.fill('8305')
  await save.click()
  assert.equal(await base.inputValue(), '/comfy/port/8305')
  await page.reload({ timeout: 30000 })
  await port.waitFor()
  assert.equal(await port.inputValue(), '8305')
  assert.deepEqual(issues, [])
  console.log('Settings passed: legacy fields, URL rejection, Enter + masking, provider round trip, ComfyUI draft probes and reload. All probes mocked; no external calls or submissions.')
} finally { await browser.close() }
