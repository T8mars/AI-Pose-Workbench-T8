// Offline regression for the legacy launcher's browser UI. 4173 is only
// a simulated origin. Only static GETs reach our temporary asset server;
// all service commands are intercepted. Never stop a user's service.
const assert = require('node:assert/strict')
const path = require('node:path')
const { EventEmitter, once } = require('node:events')
const { createServer } = require('node:http')
const { createReadStream, readFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { desktopControl } = require('tsx/cjs/api').require('../server/desktopControl.ts', __filename)
const portrait = require('../src/api/maintainedAssets.json').portrait[0]

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE })
  const dist = path.resolve(__dirname, '../dist')
  const base = 'http://127.0.0.1:4173'
  // Keep large JS response bodies off the browser automation transport.
  const mime = { '.css':'text/css', '.js':'text/javascript', '.woff2':'font/woff2', '.webp':'image/webp', '.json':'application/json' }
  const assets = createServer((req, res) => {
    if (req.method !== 'GET' || !/^\/assets\/[A-Za-z0-9._/-]+$/.test(req.url) || req.url.includes('..')) {
      res.writeHead(404).end()
      return
    }
    res.setHeader('Content-Type', mime[path.extname(req.url)] || 'application/octet-stream')
    res.setHeader('Access-Control-Allow-Origin', base)
    createReadStream(path.join(dist, req.url)).on('error', () => res.destroy()).pipe(res)
  })
  try {
    assets.listen(0, '127.0.0.1')
    await once(assets, 'listening')
    const assetHost = 'http://127.0.0.1:' + assets.address().port
    assert.notEqual(assetHost, base)
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' })
    // Only this disposable page needs to fetch JS from the second loopback port.
    await page.context().grantPermissions(['local-network-access'], {origin:base})
    page.setDefaultTimeout(12000)
    await page.addInitScript((portrait) => {
      localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({ activeProvider: 'seedance', providers: {
        seedance: { apiKey: 'validation-only-no-credential', model: 'zhenzhen-image-g-v2.6-lowprice' },
      } }))
      localStorage.setItem('pose_atlas_recipe_v3', JSON.stringify({ portrait, costume: null, pose: null }))
    }, portrait)
    let imageReads = 0, generationPosts = 0, uploads = 0, stopped = 0
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const failures = []
    page.on('requestfailed', req => {
      if (req.resourceType() === 'script') failures.push(new URL(req.url()).pathname + ':' + req.failure()?.errorText)
    })
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text().slice(0, 640)) })
    const control = desktopControl(randomBytes(32).toString('hex'), () => stopped++)
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url()), name = url.pathname
      if (url.origin === assetHost && req.method() === 'GET' && name.startsWith('/assets/')) return route.continue()
      if (url.origin !== base) return route.abort()
      if (name === '/__desktop/status' || name === '/__desktop/shutdown') {
        // Playwright can intercept the request before Chromium adds its
        // transport headers. The in-memory control never sees a real socket.
        assert.equal(new URL(req.frame().url()).origin, base)
        const headers = { host: url.host, 'sec-fetch-site': 'same-origin', ...await req.allHeaders() }
        if (req.method() === 'POST') headers.origin ??= new URL(req.frame().url()).origin
        const res = new EventEmitter()
        const result = {}
        res.writeHead = (status, headers) => Object.assign(result, { status, headers })
        res.end = body => { result.body = body; res.emit('finish') }
        control({ headers, url: name, method: req.method(), socket: { remoteAddress: '127.0.0.1' } },
          res, () => assert.fail('Unexpected middleware fallthrough'))
        assert.equal(result.status, name === '/__desktop/status' ? 200 : 202)
        return route.fulfill(result)
      }
      if (name.startsWith('/__desktop/')) return route.fulfill({ status: 404, json: {} })
      if (name === '/api/proxy') {
        const target = new URL(req.headers()['x-target-url'])
        if (req.method() === 'POST' && target.pathname === '/v1/image/generations') generationPosts++
        if (req.method() === 'POST' && target.pathname === '/v1/files/upload') uploads++
        return route.fulfill({ status: 401, json: { error: { message: 'private-response-must-not-appear' } } })
      }
      if (req.method() !== 'GET') return route.abort()
      if (name === '/' + portrait.原图 && ++imageReads === 1) return route.abort('failed')
      if (name === '/studio') return route.fulfill({ contentType: 'text/html', body:
        readFileSync(path.join(dist, 'index.html'), 'utf8').replaceAll('"/assets/', '"' + assetHost + '/assets/') })
      if (name.startsWith('/data/')) return route.fulfill({ json: [] })
      if (!/^\/assets\/[A-Za-z0-9._/-]+$/.test(name) || name.includes('..')) return route.abort()
      return route.continue({ url: assetHost + name })
    })
    await page.goto(base + '/studio')
    const stopButton = page.getByRole('button', { name: '终止服务', exact: true })
    await stopButton.waitFor().catch(async error => {
      console.error('Launcher UI errors:', errors, failures.slice(0,5), 'body:', (await page.locator('body').innerText()).slice(0, 180))
      throw error
    })
    await page.getByRole('button', { name: '生成角色图', exact: true }).click()
    await page.getByText(/参考图上传失败.*HTTP 401/).first().waitFor().catch(async error => {
      console.error('Upload checks:', {imageReads, uploads, generationPosts, errors}, (await page.locator('body').innerText()).slice(-310))
      throw error
    })
    assert.equal(imageReads, 2, 'initial image read must be retried once')
    assert.equal(uploads, 1, 'an explicit auth failure is not retried')
    assert.equal(await page.getByRole('link', { name:'检查渠道设置', exact:true }).count(), 1)
    assert(!(await page.locator('body').innerText()).includes('private-response-must-not-appear'))
    assert.equal(generationPosts, 0, 'an upload auth error must not create a generation')
    const layouts = []
    for (const width of [320, 360, 430, 768, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))
      const layout = await page.evaluate(() => {
        const doc = document.documentElement, right = doc.clientWidth
        const overflow = [...document.querySelectorAll('body *')].filter(el => {
          const rect = el.getBoundingClientRect()
          if (rect.right <= right + 1 || rect.width === 0) return false
          for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
            if (/hidden|clip|auto|scroll/.test(getComputedStyle(node).overflowX)) return false
          }
          return true
        })
        return {width: innerWidth, scroll:doc.scrollWidth, excess:overflow.slice(0,6).map(el => [el.tagName, Math.round(el.getBoundingClientRect().right), String(el.className).slice(0,78)])}
      })
      layouts.push(layout)
    }
    console.log(JSON.stringify(layouts))
    assert(layouts.every(row => row.scroll <= row.width), 'legacy launcher must fit on small screens')
    await stopButton.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(stopped, 0)
    await stopButton.click()
    const [response] = await Promise.all([
      page.waitForResponse(reply => reply.url() === base + '/__desktop/shutdown'),
      dialog.getByRole('button', { name: '终止服务' }).click(),
    ])
    assert.equal(response.status(), 202)
    await page.getByRole('button', { name: '服务已停止' }).waitFor()
    assert.equal(stopped, 1)
    assert.deepEqual(errors, [])
    console.log('Offline desktop: image retry, mock upload 401, zero generation, mobile, cancel kept service and authenticated stop called the test handler exactly once.')
  } finally {
    assets.close()
    assets.closeAllConnections()
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
