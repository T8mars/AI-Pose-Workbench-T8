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
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(30000)
  const issues: string[] = []
  page.on('pageerror', (error: Error) => issues.push(error.message))
  page.on('dialog',async(d:any)=>{issues.push('Unexpected prompt: '+d.type());await d.dismiss()})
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
  await page.goto(origin + '/poses')
  const editor = page.getByRole('dialog', { name: '3D 摆姿台' })
  const button = (name: string) => editor.getByRole('button', { name, exact: true })
  const joint = editor.getByRole('combobox', { name: '选择关节' })
  const capture=async(name:string)=>{
    const dir=process.env.BROWSER_EVIDENCE
    if(dir)await page.screenshot({path:dir+'/arm-'+name+'.png'})
  }
  await page.getByRole('button',{name:'3D 摆姿',exact:true}).click()
  await joint.waitFor()
  const preset=editor.getByRole('combobox',{name:'选择姿势预设'})
  const save=async()=>{
    const [dl]=await Promise.all([page.waitForEvent('download'),button('导出可编辑工程 ZIP').click()])
    return JSON.parse(new TextDecoder().decode(unzipSync(await readFile(await dl.path()))['scene.json'])).scene
  }
  await preset.selectOption('boxing-guard')
  await button('应用整套预设').click()
  await joint.selectOption('head')
  assert.equal(await editor.getByRole('button',{name:/只借/}).count(),0)
  for(const name of ['foot_l','foot_r','hand_r']){
    await joint.selectOption(name)
    await button(name==='hand_r'?'锁定手腕':'锁定脚底').click()
  }
  await joint.selectOption('hand_l')
  await preset.selectOption('boxing-jab')
  const before=await save()
  assert.equal(Object.keys(before.locks).length,3)
  const panel=editor.getByRole('dialog',{name:/只借左臂/})
  const inside=(name:string)=>panel.getByRole('button',{name,exact:true})
  const open=async()=>{
    await button('只借左臂').click()
    await panel.waitFor()
    await panel.locator('img').first().evaluate((image:HTMLImageElement)=>image.decode())
  }
  await open()
  assert.equal(await panel.locator('img').count(),3)
  assert.match(await panel.innerText(),/339 毫米.*保留 3 个固定点/)
  const pictures=()=>panel.locator('img').evaluateAll((imgs:HTMLImageElement[])=>imgs.map(image=>image.src))
  assert.equal(new Set(await pictures()).size,3)
  await capture('compare')
  const original=await pictures()
  await inside('左侧').click()
  assert.notDeepEqual(await pictures(),original)
  await inside('放大：只借左臂').click()
  await capture('left')
  await inside('返回三图对比').click()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.equal(await editor.isVisible(),true)
  assert.deepEqual(await save(),before)
  await open()
  await inside('采用左臂').click()
  await panel.waitFor({state:'hidden'})
  const after=await save()
  for(const key of ['locks','camera','shot','position','rotation','pelvisOffset'])assert.deepEqual(after[key],before[key],key)
  const others=Object.keys(after.q).filter(n=>!(/^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_.*l$/.test(n)))
  assert.equal(others.length,34)
  for(const name of others)assert.deepEqual(after.q[name],before.q[name],name)
  assert.notDeepEqual(after.q.upperarm_l,before.q.upperarm_l)
  await button('撤销').click()
  const undone=await save()
  for(const key of ['q','locks','shot','poles'])assert.deepEqual(undone[key],before[key],'undo '+key)
  await button('重做').click()
  const redone=await save()
  for(const key of ['q','locks','shot','poles'])assert.deepEqual(redone[key],after[key],'redo '+key)
  // Move the actual selected marker on the WebGL surface, not a synthetic keyboard nudge.
  await editor.getByLabel('透视所选关节').check()
  const point=await editor.locator('canvas[aria-label]').evaluate(async(canvas:HTMLCanvasElement)=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    const scratch=document.createElement('canvas')
    const w=scratch.width=canvas.width,h=scratch.height=canvas.height
    const ctx=scratch.getContext('2d')!;ctx.drawImage(canvas,0,0)
    const pixels=ctx.getImageData(0,0,w,h).data,b=canvas.getBoundingClientRect()
    let x=0,y=0,n=0
    for(let i=0;i<pixels.length;i+=4){
      if(pixels[i]>205&&pixels[i+1]<170&&pixels[i+2]<95){
        x+=Math.floor(i/4)%w;y+=Math.floor(i/4/w);n++
      }
    }
    if(!n)throw Error('Selected wrist is outside the viewport')
    return [b.left+x/n/w*b.width,b.top+y/n/h*b.height]
  })
  await page.mouse.move(...point)
  await page.mouse.down()
  await page.mouse.move(point[0]-9,point[1]+8,{steps:4})
  await page.mouse.up()
  const dragged=await save()
  assert.notDeepEqual(dragged.q,after.q)
  assert.deepEqual(dragged.locks,before.locks)
  assert.equal(await joint.inputValue(),'hand_l')
  await capture('drag')
  await button('锁定手腕').click()
  await preset.selectOption('boxing-guard')
  await page.setViewportSize({width:390,height:672})
  await open()
  assert.equal(await inside('采用左臂').isDisabled(),true)
  assert.match(await panel.innerText(),/手腕已固定/)
  assert.ok(await panel.evaluate((dialog:HTMLElement)=>dialog.scrollWidth<=dialog.clientWidth))
  await capture('blocked')
  await inside('取消').click()
  await button('应用整套预设').click()
  await button('继续编辑').click()
  assert.equal(Object.keys((await save()).locks).length,4)
  await button('应用整套预设').click()
  await button('清除并应用整套').click()
  assert.equal(Object.keys((await save()).locks).length,0)
  await button('撤销').click()
  assert.equal(Object.keys((await save()).locks).length,4)
  assert.deepEqual(issues,[])
  console.log('3-angle comparison, rotated preview, cancellation, single undo/redo, 34 unchanged joints, three locks, wrist drag, blocked transfer, whole-pose confirmation and undo passed')
}finally{await browser.close()}
