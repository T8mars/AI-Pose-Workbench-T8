// Loopback only. Use the real bundled rig and a fresh browser profile, never provider APIs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'

const origin = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:4816'
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE,
  downloadsPath: process.env.POSE_QA_DOWNLOADS,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(30000)
  const issues: string[] = []
  let cancelled = 0
  page.on('pageerror', (error: Error) => issues.push(error.message))
  page.on('dialog', (d: any) => {
    if (d.message().includes('已固定') && !cancelled) { cancelled++; return d.dismiss() }
    return d.accept()
  })
  await page.route('**/*', (route: any) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || url.pathname.startsWith('/api/') || req.method() !== 'GET') {
      issues.push('Unexpected request: ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    if (url.pathname.startsWith('/data/')) return route.fulfill({ json: [] })
    return route.continue()
  })
  await page.goto(origin + '/fixture')
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('kv_store')
      open.onerror = reject
      open.onsuccess = () => resolve(open.result)
    })
    const image = document.createElement('canvas').toDataURL()
    localStorage.setItem('t8_photo_locks_v1', JSON.stringify({ pose: true }))
    const tx = db.transaction('kv_store', 'readwrite')
    tx.objectStore('kv_store').put({ portrait: null, costume: null, pose: { id: 'locked-fixture', source: 'upload',
      姿势名称: '原参考', 角度: '', 分类: '上传', 体系: '上传', 缩略图: image, 原图: image } }, 'pose_atlas_recipe_v3')
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = reject })
    db.close()
  })
  await page.goto(origin + '/poses')
  const editor = page.getByRole('dialog', { name: '3D 摆姿台' })
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const joint = editor.getByRole('combobox', { name: '选择关节' })
  const project = editor.getByLabel('选择可编辑工程 ZIP')
  const review = editor.getByRole('region', { name: '工程导入预览' })
  const open = async () => {
    await page.getByRole('button', { name: '3D 摆姿', exact: true }).click()
    await joint.waitFor()
  }
  await open()
  await button('检查手脚与支撑').click()
  const limbPanel=editor.getByRole('region',{name:'手脚检查结果'})
  assert.equal(await limbPanel.getByText(/未锁定，未检查/).count(),4)
  await button('侧看左手').click()
  assert.equal(await joint.inputValue(),'hand_l')
  assert.equal(await button('采用当前视角').count(),0)
  await button('返回检查前视角').click()
  await button('采用当前视角').waitFor()
  await button('锁定手腕').click()
  await button('检查手脚与支撑').click()
  await limbPanel.getByText(/左手.*手腕.*正常/).waitFor()
  await button('撤销').click()
  await joint.selectOption('head')
  await button('关闭摆姿台').click()
  if (!await button('继续编辑').count()) {
    issues.push('Changing the saved joint closes without a dirty warning')
    await open()
    await joint.selectOption('head')
  } else {
    // Simulate moving directly from the confirmation to the name field.
    // A delayed focus restore must not steal the newly selected text.
    const held=await button('继续编辑').evaluate(btn=>new Promise<boolean>(resolve=>{
      const dialog=btn.closest('dialog')!
      const observer=new MutationObserver(()=>{
        if(dialog.querySelector('.p3d-main[inert]'))return
        observer.disconnect()
        const name=dialog.querySelector<HTMLInputElement>('aside label input')!
        name.focus();name.select()
        requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(
          document.activeElement===name&&name.selectionStart===0&&name.selectionEnd===name.value.length)))
      })
      observer.observe(dialog,{childList:true,subtree:true,attributes:true,attributeFilter:['inert']})
      btn.click()
    }))
    assert.equal(held,true,'resuming editing must not steal focus back from the title')
  }
  // A title edit must not serialize the entire rig for each keystroke.
  // Count the real camera snapshots from rig.pose(), not React renders.
  await page.evaluate(() => {
    const clone = window.structuredClone
    const state = window as any
    state.poseCopies = 0
    state.stopCounting = () => { window.structuredClone = clone; return state.poseCopies }
    window.structuredClone = function (value: any, options?: StructuredSerializeOptions) {
      if (value?.p?.length === 3 && value?.t?.length === 3 && Number.isFinite(value.zoom)) state.poseCopies++
      return clone.call(window, value, options)
    } as typeof window.structuredClone
  })
  await editor.getByLabel('姿势名称').fill('')
  assert.equal(await editor.getByLabel('姿势名称').inputValue(),'')
  await editor.getByLabel('姿势名称').pressSequentially('QA chair')
  const copies = await page.evaluate(() => (window as any).stopCounting())
  console.log('Camera snapshots from title edits:', copies)
  assert.equal(copies, 0)
  await button('添加踏台').click()
  await button('移除踏台').waitFor()
  await button('撤销').click()
  await button('添加踏台').waitFor()
  await button('重做').click()
  await button('移除踏台').waitFor()
  await button('撤销').click()
  await button('添加踏台').waitFor()
  await editor.getByLabel('输出画幅').selectOption('1:1')
  await button('座椅').click()
  const x = editor.locator('input[name=x]')
  const original = await x.inputValue()
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出可编辑工程 ZIP').click()])
  const file = { name: 'chair.zip', mimeType: 'application/zip', buffer: await readFile(await download.path()) }
  const scene = JSON.parse(new TextDecoder().decode(unzipSync(file.buffer)['scene.json']))
  assert.equal(scene.controls.joint, 'head')
  assert.equal(scene.scene.outputSettings.frame, '1:1')
  await x.fill('12')
  await button('应用道具尺寸').click()
  await button('检查支点与穿插').click()
  const audit = editor.getByText(/^道具穿入最深/)
  await audit.waitFor()
  await project.setInputFiles(file)
  await button('打开可编辑工程').waitFor({timeout:8000}).catch(async () => {
    throw Error('Import failed: ' + await editor.locator('.p3d-status').innerText())
  })
  await button('打开可编辑工程').click()
  await button('放弃并切换').click()
  await review.waitFor({ state: 'hidden' })
  assert.equal(await x.inputValue(), original)
  if (await audit.count()) issues.push('New project shows the prior support audit')
  await button('预览输出').click()
  const preview = editor.getByRole('img', { name: '实际输出参考图' })
  await preview.waitFor()
  await button('旋转关节').click()
  if (await preview.count()) {
    issues.push('Rotate tool still blocked behind preview')
    await button('返回编辑').click()
  }
  await button('X+').click()
  await button('使用此姿势').click()
  await page.waitForFunction(() => !document.querySelector('dialog.p3d[open]') ||
    (document.querySelector('.p3d-status')?.textContent || '').includes('已取消'))
  assert.equal(cancelled, 1)
  if (!await editor.isVisible()) {
    issues.push('Cancelled locked pose closes editor and loses edits')
    await open()
  }
  const saved = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const open = indexedDB.open('pose_atlas_studio_db', 1)
      open.onsuccess = () => resolve(open.result)
    })
    const store = db.transaction('kv_store').objectStore('kv_store')
    const keys = store.getAllKeys()
    const recipe = store.get('pose_atlas_recipe_v3')
    await new Promise<void>(resolve => { store.transaction.oncomplete = () => resolve() })
    db.close()
    return { id: recipe.result.pose.id, scenes: keys.result.filter(k => String(k).startsWith('t8/pose3d/scenes/')).length }
  })
  assert.equal(saved.id, 'locked-fixture')
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.t8_photo_locks_v1).pose), true)
  if (saved.scenes) issues.push('Cancelled use leaves an orphan scene')
  await project.setInputFiles(file)
  await review.waitFor()
  await page.keyboard.press('Escape')
  if (!await editor.isVisible() || await review.count() || await button('继续编辑').count()) {
    issues.push('Escape ignored the open project review')
  }
  assert.deepEqual(issues, [])
  assert.equal(await editor.getByLabel('姿势名称').inputValue(), 'QA chair')
  assert.ok(await button('撤销').isEnabled())
  await button('关闭摆姿台').click()
  await button('继续编辑').click()
  await button('使用此姿势').click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.t8_photo_locks_v1).pose), false)
  await page.getByRole('button', { name: '编辑 3D 姿势', exact: true }).click()
  await joint.waitFor()
  assert.equal(await editor.getByLabel('姿势名称').inputValue(), 'QA chair')
  assert.equal(await editor.getByLabel('输出画幅').inputValue(), '1:1')
  assert.deepEqual(issues, [])
  console.log('3D editor: joint dirty, ZIP round trip and audit reset, rotate from preview, cancelled use preserved original and no scene, Escape dismissed only review, explicit retry and reopen; 0 API calls.')
} finally { await browser.close() }
