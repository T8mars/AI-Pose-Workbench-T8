// Isolated local test; simulates the vendor and never uses real credentials.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(process.env.PLAYWRIGHT_MODULES, 'playwright'))
const { setTimeout: delay } = require('node:timers/promises')
const base = 'http://127.0.0.1:4184'
const configs = [{
  name: 'RunningHub 国内', host: 'www.runninghub.cn', appId: '2103914608196145154', key: 'fixture-cn-only',
  link: 'https://www.runninghub.cn/user-center/1819214514410942465/webapp?inviteCode=kol01-rh099',
}, {
  name: 'RunningHub 海外', host: 'www.runninghub.ai', appId: '2103915003115216897', key: 'fixture-global-only',
  link: 'https://www.runninghub.ai/user-center/1907375370302308353/webapp?inviteCode=rh-v1121',
}]
const resultURL = 'https://rh-images.xiaoyaoyou.com/fixture/output/edited.png'

async function main() {
  const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4184', '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  })
  let serverLog = ''
  preview.stdout.on('data', b => { serverLog += b })
  preview.stderr.on('data', b => { serverLog += b })
  let browser
  try {
    for (let i = 0; i < 40 && !serverLog.includes('127.0.0.1:4184'); i++) {
      if (preview.exitCode !== null) throw Error(serverLog)
      await delay(250)
    }
    assert.match(serverLog, /127\.0\.0\.1:4184/)
    for (const region of configs) {
      // This request reaches the real freshly started proxy, but stops before the vendor.
      const res = await fetch(base + '/api/proxy', { headers: { 'x-target-url': 'https://' + region.host + '/api/webapp/apiCallDemo?webappId=' + region.appId } })
      assert.equal(res.status, 401)
      assert.match(await res.text(), /RunningHub API Key is required/)
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } })
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto(base + '/settings')
    const tab = (region) => page.getByRole('button', { name: new RegExp(region.name) })
    const input = page.locator('#provider-api-key')
    const apply=()=>page.getByRole('button',{name:'保存并应用到合成台',exact:true}).click()
    const active=()=>page.evaluate(()=>JSON.parse(localStorage.pose_atlas_api_config_v3||'{}').activeProvider||'seedance')
    const initial=await active()
    await tab(configs[0]).click()
    assert.equal(await input.getAttribute('type'), 'password')
    assert.equal(await page.getByRole('link', {name: '获取国内 API Key'}).getAttribute('href'), configs[0].link)
    assert.equal(await page.getByRole('link', {name: '获取海外 API Key'}).getAttribute('href'), configs[1].link)
    await input.fill(configs[0].key)
    await page.getByRole('button', { name: '显示 API Key' }).click()
    assert.equal(await input.getAttribute('type'), 'text')
    await tab(configs[1]).click()
    assert.equal(await input.getAttribute('type'), 'password')
    assert.equal(await input.inputValue(), '')
    await input.fill(configs[1].key)
    assert.equal(await active(),initial)
    await tab(configs[0]).click()
    assert.equal(await input.inputValue(),configs[0].key)
    await apply()
    assert.equal(await active(),'runninghub-cn')
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.pose_atlas_api_config_v3).providers['runninghub-global'].apiKey),'')
    await tab(configs[1]).click()
    assert.equal(await input.inputValue(),configs[1].key)
    await apply()
    assert.equal(await active(),'runninghub-global')
    await page.reload()
    await tab(configs[1]).waitFor()
    assert.equal(await input.inputValue(), configs[1].key)
    await tab(configs[0]).click()
    assert.equal(await input.inputValue(), configs[0].key)
    const fixturePNG = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#2b48aa'
      ctx.fillRect(0, 0, 32, 32)
      return canvas.toDataURL().split(',')[1]
    })
    const png = Buffer.from(fixturePNG, 'base64')
    await page.route('https://**/*', route => route.abort())
    const callLog = []
    await page.route('**/api/proxy', async route => {
      const req = route.request()
      const target = new URL(req.headers()['x-target-url'])
      if (target.href === resultURL) {
        assert.equal(req.headers().authorization, undefined)
        return route.fulfill({ body: png, contentType: 'image/png' })
      }
      const provider = configs.find(x => x.host === target.hostname)
      assert.ok(provider)
      assert.equal(req.headers().authorization, 'Bearer ' + provider.key)
      callLog.push(provider.host + target.pathname)
      if (target.pathname === '/api/webapp/apiCallDemo') {
        assert.equal(target.searchParams.get('webappId'), provider.appId)
        assert.equal(target.searchParams.has('apiKey'), false)
        return route.fulfill({ json: { code: 0, data: { nodeInfoList: [
          { nodeId: '8', fieldName: 'image', fieldType: 'IMAGE' },
          { nodeId: '1', fieldName: 'prompt', fieldType: 'STRING' },
        ] } } })
      }
      if (target.pathname === '/openapi/v2/media/upload/binary') {
        assert.match(req.headers()['content-type'], /^multipart\/form-data;/)
        return route.fulfill({ json: { code: 0, data: { fileName: 'openapi/test.png' } } })
      }
      if (target.pathname === '/task/openapi/ai-app/run') {
        assert.equal(req.postDataJSON().webappId, provider.appId)
        assert.equal(req.postDataJSON().nodeInfoList[1].fieldValue, 'openapi/test.png')
        return route.fulfill({ json: { code: 0, data: { taskId: provider === configs[0] ? '2103000000000000001' : '2103000000000000002' } } })
      }
      assert.equal(target.pathname, '/openapi/v2/query')
      assert.equal(req.postDataJSON().taskId, provider === configs[0] ? '2103000000000000001' : '2103000000000000002')
      return route.fulfill({ json: { status: 'SUCCESS', results: [{ url: resultURL, outputType: 'png' }] } })
    })
    for (const region of configs) {
      await page.goto(base + '/settings')
      await tab(region).click()
      await apply()
      await page.getByRole('link', { name: '返回合成台' }).click()
      const txt = page.locator('main textarea').last()
      const prompt = region.name + '：保留轮廓，转换为线稿'
      await txt.fill(prompt)
      const image = page.locator('main input[type=file][multiple]')
      if (region === configs[0]) await image.setInputFiles({ name: 'test-reference.png', mimeType: 'image/png', buffer: png })
      await page.getByPlaceholder('备注(如:配饰/背景)').waitFor()
      await page.getByRole('button', { name: '生成角色图' }).click()
      await page.getByText('已完成 1/1', { exact: true }).waitFor()
      await page.getByRole('button', { name: '生成角色图' }).waitFor()
      await page.goto(base + '/history')
      await page.getByRole('textbox', { name: '搜索历史记录' }).fill(prompt)
      await page.getByRole('button', { name: '对比参考', exact: true }).first().waitFor()
    }
    for (const region of configs) {
      assert.deepEqual(callLog.filter(item => item.startsWith(region.host)), [
        '/api/webapp/apiCallDemo', '/openapi/v2/media/upload/binary', '/task/openapi/ai-app/run', '/openapi/v2/query',
      ].map(p => region.host + p))
    }
    assert.deepEqual(errors, [])
    console.log('Fresh proxy: correct region + no credential -> HTTP 401 for both.')
    console.log('Browser: independent saved keys, exact referral links, both app routes, upload, one submit per region, query, download and history passed. Vendor traffic mocked.')
  } finally {
    if (browser) await browser.close()
    preview.kill()
  }
}

main().catch(e => { console.error(e); process.exitCode = 1 })
