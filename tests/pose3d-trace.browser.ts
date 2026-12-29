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
  const open = async () => {
    await page.getByRole('button', { name: '3D 摆姿', exact: true }).click()
    await joint.waitFor()
  }

  const fileInput=editor.getByLabel('选择临摹底图')
  const layer=editor.locator('.trace-layer img')
  const guide=await page.evaluate(()=>{
    const c=document.createElement('canvas')
    c.width=200;c.height=440
    const ctx=c.getContext('2d')!
    ctx.fillStyle='#e13366';ctx.fillRect(0,0,200,440)
    ctx.fillStyle='#113377';ctx.fillRect(25,25,130,310)
    return c.toDataURL().split(',')[1]
  })
  const file={name:'not-to-export.png',mimeType:'image/png',buffer:Buffer.from(guide,'base64')}
  const zip=async(name:string)=>{
    const [dl]=await Promise.all([page.waitForEvent('download'),button(name).click()])
    return unzipSync(await readFile(await dl.path()))
  }
  const views=async()=>{
    await button('保存五视图').click()
    await editor.waitFor({state:'hidden',timeout:45000})
    const list=await page.evaluate(async()=>{
      const db=await new Promise<IDBDatabase>(ok=>{const r=indexedDB.open('pose_atlas_studio_db');r.onsuccess=()=>ok(r.result)})
      const tx=db.transaction('kv_store'),store=tx.objectStore('kv_store')
      const q=store.get('pose_atlas_custom_poses_v1'),data=store.getAll()
      await new Promise<void>((ok,no)=>{tx.oncomplete=()=>ok();tx.onabort=no})
      db.close()
      const scene=q.result[0].pose3dSceneId
      return {pngs:q.result.filter((row:any)=>row.pose3dSceneId===scene).map((row:any)=>row.原图),
        leak:JSON.stringify(data.result).includes('not-to-export.png')||JSON.stringify(localStorage).includes('not-to-export.png')}
    })
    assert.equal(list.pngs.length,5);assert.equal(list.leak,false)
    return list.pngs
  }
  await open()
  const without=await zip('下载三通道 ZIP')
  await button('返回编辑').click()
  const first=await views()
  await open()
  await fileInput.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not an image')})
  await editor.getByRole('alert').waitFor()
  assert.equal(await layer.count(),0)
  await fileInput.setInputFiles(file)
  await layer.waitFor()
  const url=await layer.getAttribute('src')
  assert.ok(url.startsWith('blob:'))
  const box=await layer.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2
  assert.equal(await page.evaluate(([x,y]:number[])=>document.elementFromPoint(x,y)?.tagName,[x,y]),'CANVAS')
  await button('移动底图').click()
  const transform=()=>layer.evaluate((el:HTMLElement)=>el.style.transform)
  const originFrame=await transform()
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+46,y-40,{steps:6})
  await page.mouse.up()
  assert.notEqual(await transform(),originFrame)
  await editor.getByLabel('底图缩放').fill('160')
  await editor.getByLabel('底图透明度').fill('33')
  assert.match(await transform(),/1\.6/)
  assert.equal(await layer.evaluate((e:HTMLElement)=>e.style.opacity),'0.67')
  await button('锁定并摆姿').click()
  await button('按住对照').hover()
  await page.mouse.down()
  assert.equal(await layer.evaluate((e:HTMLElement)=>e.style.opacity),'0')
  await page.mouse.up()
  assert.equal(await layer.evaluate((e:HTMLElement)=>e.style.opacity),'0.67')
  if(process.env.T8_COMPARE_DIR)await page.screenshot({path:process.env.T8_COMPARE_DIR+'/trace.png'})
  const archive=await zip('导出可编辑工程 ZIP')
  const scene=new TextDecoder().decode(archive['scene.json'])
  assert.doesNotMatch(scene,/not-to-export|blob:|trace-layer/)
  assert.ok(!scene.includes(guide))
  const withLayer=await zip('下载三通道 ZIP')
  assert.equal(await layer.count(),0)
  const channels=Object.keys(without).filter(n=>n.endsWith('.png'))
  assert.equal(channels.length,3)
  for(const name of channels)assert.ok(Buffer.from(withLayer[name]).equals(Buffer.from(without[name])),name+' differs')
  await button('返回编辑').click()
  const second=await views()
  for(const [i,src] of first.entries())assert.ok(src===second[i],'view mismatch '+(i+1))
  await open()
  assert.equal(await layer.count(),0)
  await fileInput.setInputFiles(file)
  await layer.waitFor()
  await button('侧面').first().click()
  assert.equal(await layer.count(),0)
  await button('显示底图').click()
  await layer.waitFor()
  await button('移除底图').click()
  assert.equal(await layer.count(),0)
  assert.deepEqual(issues,[])
  console.log('PASS: rejected invalid bytes, locked click-through, drag/opacity/scale/hold, camera hides, clear, project has no trace. 3/3 channels and 5/5 saved views byte identical, no API.')
} finally {await browser.close()}
