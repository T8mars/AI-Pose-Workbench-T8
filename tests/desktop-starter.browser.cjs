// Native Electron browser regression. Provider calls are fulfilled locally.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { _electron } = require(process.env.PLAYWRIGHT_MODULE)
const { build } = require('esbuild')

async function main() {
  const evidence = process.env.DESKTOP_TEST_OUT
  const stage = await fs.mkdtemp(path.join(evidence, 'electron-app-'))
  const runtime = path.join(stage, 'electron')
  await fs.mkdir(runtime)
  await fs.writeFile(path.join(stage, 'package.json'), '{"name":"t8-roadmap-test","version":"2.1.0","main":"electron/main.cjs"}')
  await build({ entryPoints: ['electron/main.mjs'], outfile: path.join(runtime, 'main.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'] })
  for (const file of ['preload.cjs','setup.html','setup.css','setup.mjs']) await fs.copyFile(path.join('electron',file), path.join(runtime,file))
  // The read-only stock media alone are several GiB. Local repeated runs can
  // link just these files on the same drive. HTML and other mutable files stay separate.
  const linkMedia = process.env.T8_TEST_LINK_MEDIA === '1'
  let linked = 0
  await fs.cp('dist',path.join(stage,'dist'), { recursive: true,
    async filter(src, dest) {
      if (!linkMedia || !/^assets\/system-(portraits|poses|costumes)\/.+\.webp$/i.test(path.relative('dist',src).split(path.sep).join('/'))) return true
      assert.ok((await fs.lstat(src)).isFile())
      await fs.link(src, dest)
      linked++
      return false
    }
  })
  if(linkMedia)console.log('Read-only bundled WebP links:',linked)
  const html = path.join(stage,'dist','index.html')
  await fs.writeFile(html,(await fs.readFile(html,'utf8')).replace(/<script defer src="https:\/\/u\.authbox\.cn\/script\.js"[^>]*><\/script>/, ''))
  const profile = path.join(stage, 'test-profile')
  const args = [stage, '--user-data-dir=' + profile, '--lang=zh-CN', '--headless', '--disable-gpu',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  const launch = () => _electron.launch({ executablePath: process.env.ELECTRON_EXECUTABLE, args, timeout: 25_000 })
  let app = await launch()
  try {
    let page = await app.firstWindow()
    page.setDefaultTimeout(12_000)
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.waitForURL('**/setup.html')
    const selectStarter = page.getByRole('button',{ name:'先用随包图库', exact:true })
    if (process.env.PHASE03_BASELINE_PROBE === '1') {
      assert.equal(await selectStarter.count(), 0)
      const reply = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('typeof window.desktopRestart'))
      assert.equal(reply, 'undefined')
      console.log('Old first-run picker: bundled option=0; restart safety bridge=undefined.')
      return
    }

    let vendors = 0, proxy = 0, posts = 0, queries = 0, uploads = 0
    let respondToSubmit
    const token = 'fixture-not-a-key'
    const original = '1234567890123456789'
    await page.route('https://**/*', route => { vendors++; return route.abort() })
    await page.route('**/api/proxy', async route => {
      proxy++
      const request = route.request()
      const target = new URL(request.headers()['x-target-url'])
      assert.equal(target.origin, 'https://www.runninghub.cn')
      assert.equal(request.headers().authorization, 'Bearer ' + token)
      if (target.pathname === '/api/webapp/apiCallDemo') {
        return route.fulfill({ json: { code: 0, data: { nodeInfoList: [
          { nodeId: '1', fieldName: 'prompt', fieldType: 'STRING' },
          ...[2,3,4].map(nodeId => ({ nodeId, fieldName: 'image', fieldType: 'IMAGE' })),
        ] } } })
      }
      if (target.pathname === '/openapi/v2/media/upload/binary') {
        uploads++; return route.fulfill({ json: { code: 0, data: { fileName: 'fixture/local' + uploads + '.png' } } })
      }
      if (target.pathname === '/task/openapi/ai-app/run') {
        posts++
        await new Promise(resolve => { respondToSubmit = resolve })
        return route.fulfill({ json: { code: 0, data: { taskId: original } } })
      }
      assert.equal(target.pathname, '/openapi/v2/query')
      assert.deepEqual(request.postDataJSON(), { taskId: original })
      queries++
      return route.fulfill({ json: { status: 'RUNNING' } })
    })
    await page.evaluate(() => localStorage.setItem('pose_atlas_lang_v1', 'zh'))
    let starterActions=0, searches=0
    async function starterClick(locator) { await locator.click(); starterActions++ }
    await starterClick(selectStarter)
    await page.waitForURL('**/studio')
    await page.getByText('正在使用随包图库', { exact: true }).waitFor()
    await starterClick(page.getByRole('button', { name:'从图库选择' }))
    const modal = page.getByRole('dialog', { name: '从图库选择' })
    for (const [slot, keyword] of [['人像', 'T8-FACE-JP-001'], ['服装', 'T8-STARTER-UTILITY-001'], ['姿势', 't8_step_turn_P080_front']]) {
      const tab=modal.getByRole('tab',{ name:slot })
      if(await tab.getAttribute('aria-selected')!=='true') await starterClick(tab)
      await modal.getByRole('textbox', { name: '搜索图库' }).fill(keyword)
      searches++
      const card = modal.locator('button[title][aria-pressed]').first()
      await card.waitFor()
      await card.locator('img').evaluate(img => img.decode())
      await starterClick(card)
    }
    await starterClick(modal.getByRole('button', { name:'完成选图', exact:true }))
    await starterClick(page.getByRole('button',{name:'参考拼图',exact:true}))
    const preview = page.getByRole('dialog', { name: '参考图拼合卡片' }).getByAltText('参考拼图')
    await preview.waitFor()
    await preview.evaluate(img => img.decode())
    await page.keyboard.press('Escape'); starterActions++
    const prompt = await page.locator('main textarea').last().inputValue()
    assert.match(prompt,/蓝灰工装/)
    assert.match(prompt,/踏台回望/)
    // Verify the exact text passed to the clipboard writer, without touching the user's clipboard.
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.__fixtureClipboard = text } })
    await starterClick(page.getByRole('button',{name:'复制',exact:true}))
    assert.equal(await page.evaluate(() => window.__fixtureClipboard), prompt)
    assert.deepEqual([proxy, posts, vendors], [0,0,0])
    console.log('Offline native profile: explicit starter, 3 decoded reference images, decoded composite, prompt copied, vendor/proxy/generation requests=0. Recorded clicks/keys='+starterActions+', searches='+searches+'.')
    await page.evaluate(() => window.scrollTo(0,0))
    if (process.env.BROWSER_EVIDENCE) await page.screenshot({ path: path.join(evidence,'starter-studio.png') })
    await page.getByRole('link', { name: '图库总览', exact: true }).click()
    // The starter pack also ships maintained assets. Only one of the two
    // legacy starter outfits is SFW; count all other allowed rows by category.
    const visible = require('../src/api/maintainedAssets.json').costume
      .filter(row => !row.敏感 && !['内衣・睡衣','性感穿搭','性感汉服'].includes(row.分类))
    const anime = visible.filter(row => row.一级分类 === '二次元').length
    const real = visible.length - anime + 1
    await page.getByText('现实 ' + real.toLocaleString('zh-CN') + ' · 二次元 ' + anime.toLocaleString('zh-CN'), { exact: true }).waitFor()
    assert.equal(await page.getByText('1,439', { exact: true }).count(), 0)
    assert.equal(await page.getByAltText(/梅酒红/).count(), 0)
    await page.getByRole('link', { name: /^AI 写真创作工作台(?: PRO)?$/ }).click()
    console.log('Starter overview: shows the real catalog counts and keeps sensitive outfits hidden in Safe Mode.')

    const inspect = () => app.evaluate(({ BrowserWindow, ipcMain }) => new Promise(resolve => {
      const win = BrowserWindow.getAllWindows()[0]
      const id = 'probe-' + Math.random()
      const off = () => ipcMain.removeListener('desktop:restart-reply', receive)
      const timeout = setTimeout(() => { off(); resolve('timeout') }, 3500)
      function receive(event, which, state) {
        if (event.sender !== win.webContents || id !== which) return
        off(); clearTimeout(timeout)
        win.webContents.send('desktop:restart-release', id)
        resolve(state)
      }
      ipcMain.on('desktop:restart-reply', receive)
      win.webContents.send('desktop:restart-request', id)
    }))
    assert.equal(await inspect(), 'ready')
    const setUnknown = async enabled => page.evaluate(value => new Promise((resolve,reject) => {
      const open = indexedDB.open('pose_atlas_studio_db',1)
      open.onerror = reject
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('kv_store','readwrite')
        if (value) tx.objectStore('kv_store').put({ unknown:true,provider:'runninghub-cn',prompt:'fixture' },'pose_atlas_active_task_v1')
        else tx.objectStore('kv_store').delete('pose_atlas_active_task_v1')
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = reject
      }
    }), enabled)
    await setUnknown(true)
    assert.equal(await inspect(), 'unknown')
    await setUnknown(false)
    assert.equal(await inspect(), 'ready')

    // Go through real configuration UI, but substitute the network at the browser boundary.
    await page.getByRole('link', { name: '配置 API Key' }).click()
    await page.getByRole('button',{ name: /RunningHub 国内/ }).click()
    await page.getByLabel('RunningHub 国内 API Key').fill(token)
    assert.equal(posts,0)
    await page.getByRole('button',{name:'保存并应用到合成台',exact:true}).click()
    await page.getByRole('link',{ name: '返回合成台' }).click()
    await page.getByRole('button',{ name: '生成角色图', exact:true }).click()
    for (let i=0;i<100 && !respondToSubmit;i++) await delay(80)
    assert.equal(typeof respondToSubmit,'function')
    assert.deepEqual([posts, uploads],[1,3])
    assert.equal(await inspect(),'busy')
    respondToSubmit()
    for (let i=0;i<100 && queries===0;i++) await delay(50)
    assert.ok(queries)
    assert.equal(await inspect(),'ready')
    await page.reload()
    for (let i=0;i<100 && queries<2;i++) await delay(50)
    assert.ok(queries>=2)
    assert.equal(posts,1)
    console.log('Native restart fence: idle=ready, unknown receipt=unknown, in-flight submission=busy, durably saved ID=ready; reload queried original ID; generation POST=1.')
    assert.deepEqual(errors, [])
    assert.equal(vendors,0)

    // Blank the fake key before closing so the restored profile does not call any
    // service before the second Playwright connection can install its routes.
    await page.evaluate(() => {
      const key = 'pose_atlas_api_config_v3'
      const config = JSON.parse(localStorage.getItem(key))
      config.providers['runninghub-cn'].apiKey = ''
      localStorage.setItem(key, JSON.stringify(config))
    })
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    await page.waitForURL('**/studio')
    await page.getByText('正在使用随包图库', { exact: true }).waitFor()
    assert.equal(await fs.readFile(path.join(profile,'gallery-starter.json'), 'utf8'), 'true')
    console.log('Relaunch: bundled choice persisted in isolated profile without requiring full sync.')
  } finally {
    await app.close()
  }
}

main().catch(e => { console.error(e); process.exitCode = 1 })
