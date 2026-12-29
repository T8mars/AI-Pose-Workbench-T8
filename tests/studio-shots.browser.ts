// Requires a built app at STUDIO_TEST_URL. Clean profile, local swatches, mocked network.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1460,height:940},serviceWorkers:'block'})
page.setDefaultTimeout(9000)
const errors:string[]=[]
const shots:string[]=[]
const dlg=page.getByRole('dialog',{name:'写真导演',exact:true})
const b=(name:string,p=dlg)=>p.getByRole('button',{name,exact:true})
const row=(i:number)=>dlg.locator('article').nth(i-1)
const pose=(i:number)=>row(i).getByRole('button',{name:'第'+i+'轮重抽姿势'}).locator('img').getAttribute('src')
const text=(i:number)=>row(i).locator('p.whitespace-pre-wrap').textContent()
const save=async(name:string)=>{
  const summary=dlg.locator('summary').filter({hasText:'系列卡'}).first()
  if(!await dlg.getByLabel('系列名称').isVisible())await summary.click()
  await dlg.getByLabel('系列名称').fill(name)
  const count=await b('载入计划').count()
  await b('另存').click()
  await b('载入计划').nth(count).waitFor()
}
try{
  let swatches:Buffer[]
  let failDepth=false
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  page.on('dialog',(d:any)=>d.accept())
  await page.route('**/*',async(route:any)=>{
    const req=route.request(),u=new URL(req.url())
    if(u.origin!==origin){errors.push(u.hostname);return route.abort()}
    if(failDepth&&u.pathname.includes('/img/depth/')&&u.pathname.includes('_diag.'))
      return route.fulfill({status:404,body:'test: no depth file'})
    if(u.pathname==='/fixture')return route.fulfill({body:'<html></html>',contentType:'text/html'})
    if(u.pathname==='/api/proxy'){
      const target=req.headers()['x-target-url']
      if(target.endsWith('/v1/files/upload'))return route.fulfill({json:{url:'https://media.seedance.nz/ref.png'}})
      if(req.method()==='POST'&&target.endsWith('/v1/image/generations')){
        const id='mock-'+(shots.push(req.postDataJSON().prompt))
        return route.fulfill({json:{task_id:id}})
      }
      if(/mock-\d+$/.test(target)){
        if(target.endsWith('-1'))await new Promise(r=>setTimeout(r,300))
        const n=Number(target.match(/mock-(\d+)$/)![1])
        return route.fulfill({json:{data:{status:'SUCCESS',result_url:'https://media.seedance.nz/fixture-'+n+'.png'}}})
      }
      const index=target.match(/^https:\/\/media\.seedance\.nz\/fixture-(\d+)\.png$/)
      if(index)return route.fulfill({body:swatches[Number(index[1])-1],contentType:'image/png'})
    }
    if(u.pathname.startsWith('/api/')||req.method()!=='GET'){errors.push(u.pathname);return route.abort()}
    if(u.pathname.startsWith('/data/'))return route.fulfill({json:[]})
    return route.continue()
  })
  await page.goto(origin+'/fixture')
  swatches=(await page.evaluate(()=>{
    const c=document.createElement('canvas')
    c.width=c.height=128
    const ctx=c.getContext('2d')!
    ctx.fillStyle='#689';ctx.fillRect(0,0,128,128)
    const src=c.toDataURL()
    const portrait={id:'face',source:'upload',原图:src,缩略图:src,标题:'测试样图',宽:128,高:128}
    localStorage.pose_atlas_api_config_v3=JSON.stringify({providers:{seedance:{apiKey:'fixture-only',baseUrl:'https://www.zzai.app'}}})
    localStorage.pose_atlas_recipe_v3=JSON.stringify({portrait,pose:null,costume:null,extraImages:[]})
    return Array.from({length:8},(_,i)=>{
      ctx.fillStyle='rgb('+(32+24*i)+','+(170-11*i)+','+(204-19*i)+')'
      ctx.fillRect(0,0,128,128)
      return c.toDataURL().split(',')[1]
    })
  })).map((src:string)=>Buffer.from(src,'base64'))
  await page.goto(origin+'/studio')
  await b('写真导演',page).click()
  await b('同装换姿').click()
  await dlg.locator('summary[aria-label="排表规则"]').click()
  await dlg.getByLabel('排表种子',{exact:true}).fill('11')
  await dlg.getByLabel('计划轮数').fill('20')
  await b('预览计划').click()
  await row(20).waitFor()
  const poses=()=>Promise.all(Array.from({length:20},(_,i)=>pose(i+1)))
  const before=await poses()
  const picker=page.getByRole('dialog',{name:/指定第 8 轮/})
  await b('第8轮指定姿势').click()
  await b('本轮换为斜侧',picker).click()
  await picker.getByText('仅本轮采用此机位，不更改全局角度筛选。').waitFor()
  await b('确认替换',picker).click()
  await picker.waitFor({state:'hidden'})
  const alt=await poses()
  assert.match(alt[7],/_diag\./)
  assert.deepEqual(alt.map((a,i)=>a===before[i]?0:i+1).filter(Boolean),[8])
  assert.equal(await row(8).getByRole('checkbox').first().isChecked(),false)
  assert.equal(await dlg.getByLabel('姿势参考角度').inputValue(),'正面')
  await save('one-angle')
  await b('撤销调整').click()
  assert.deepEqual(await poses(),before)
  await b('载入计划').first().click()
  await row(8).locator('img[src*="_diag."]').waitFor()
  assert.deepEqual(await poses(),alt)
  await b('第8轮指定姿势').click()
  const occupied=before[11].match(/P[0-9]+/)![0]
  await picker.getByLabel('搜索替换素材').fill(occupied)
  await picker.locator('button:has(img[src*="'+occupied+'_front"])').first().click()
  await b('确认替换',picker).click()
  await b('查看第 12 轮',picker).click()
  await picker.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-photo-round')==='12')
  assert.deepEqual(await poses(),alt)
  await b('第8轮指定姿势').click()
  const target=['P349','P379','P323','P322','P352','P376','P343'].find(num=>!before.some(url=>url.includes(num)))!
  await picker.getByLabel('搜索替换素材').fill(target)
  await picker.locator('button:has(img[src*="'+target+'_front"])').first().click()
  await b('确认替换',picker).click()
  await picker.waitFor({state:'hidden'})
  assert.ok((await pose(8)).includes(target))
  console.log('PASS: chose another camera in a front-only plan, 19/20 unchanged, undo and card restore, selected',target)
  const depthToggle=dlg.getByLabel('深度图',{exact:true})
  await depthToggle.check()
  await b('预览计划').click()
  await row(8).locator('img[src*="/depth/"]').first().waitFor()
  const firstDepth=await pose(8)
  failDepth=true
  await b('第8轮指定姿势').click()
  await b('本轮换为斜侧',picker).click()
  await picker.getByText('深度图不可用，请换一个机位或素材。').waitFor()
  assert.ok(await b('确认替换',picker).isDisabled())
  await b('取消',picker).click()
  await picker.waitFor({state:'hidden'})
  assert.equal(await pose(8),firstDepth)
  failDepth=false
  await b('第8轮指定姿势').click()
  await b('本轮换为俯视',picker).click()
  await b('确认替换',picker).click()
  await picker.waitFor({state:'hidden'})
  const actualDepth=await pose(8)
  assert.ok(actualDepth.includes('/depth/')&&actualDepth!==firstDepth)
  await depthToggle.uncheck()
  console.log('PASS: missing depth did not fall back to a line drawing; another camera decoded and was selected.')
  await b('四镜样板 · 灰棚一把椅').click()
  await row(1).locator('img[src*="P322_front"]').waitFor()
  assert.equal(await dlg.locator('article').count(),4)
  assert.match(await text(3),/头肩近景/)
  await b('分镜',row(2)).click()
  const edit=page.getByRole('dialog',{name:'第 2 轮分镜'})
  await edit.getByLabel('分镜表情').selectOption('俏皮')
  await b('应用到本镜',edit).click()
  assert.match(await text(2),/单眼轻眨/)
  await b('下移第 2 镜').click()
  assert.match(await pose(3),/P349_diag/)
  assert.match(await text(3),/单眼轻眨/)
  const prompts=()=>Promise.all([1,2,3,4].map(text))
  const frozen=await prompts()
  await save('Four shots')
  await b('撤销调整').click()
  await b('载入计划').first().click()
  await row(3).locator('img[src*="P349_diag"]').waitFor()
  assert.deepEqual(await prompts(),frozen)
  console.log('PASS: storyboard, setting + view + text moved, saved, reloaded 4/4')
  await b('本轮试四格',row(3)).click()
  const grid=dlg.getByRole('region',{name:'四格试拍选片'})
  await grid.waitFor()
  for(const i of [1,2,3,4]){
    assert.match(await pose(i),/P349_diag/)
    assert.match(await text(i),/单眼轻眨/)
  }
  const trialPrompts=await prompts()
  assert.equal(new Set(trialPrompts).size,4)
  assert.equal(shots.length,0)
  await dlg.getByLabel('每轮张数').selectOption('2')
  await b('提交所选').click()
  await b('确认提交').click()
  await dlg.waitFor({state:'hidden'})
  await b('写真导演',page).click()
  await grid.locator('img').nth(3).waitFor({timeout:32000})
  assert.equal(shots.length,8)
  const seen=new Set<number>()
  for(const copy of ['1','2'])for(const id of 'ABCD'){
    await grid.getByLabel('切换 '+id+' 份次',{exact:true}).selectOption(copy)
    const image=grid.getByAltText('试拍成片 '+id+' · 第 '+copy+' 份')
    await image.waitFor()
    const value=await image.evaluate(async (node:HTMLImageElement)=>{
      for(let i=0;i<150&&!node.getAttribute('src');i++)await new Promise(r=>setTimeout(r,30))
      await node.decode()
      const c=document.createElement('canvas')
      c.width=c.height=1
      const ctx=c.getContext('2d')!
      ctx.drawImage(node,0,0,1,1)
      return ctx.getImageData(0,0,1,1).data[0]
    })
    const index=Math.round((value-32)/24)
    assert.ok(index>=0&&index<8&&!seen.has(index),id+' received repeated or unknown image '+index)
    seen.add(index)
    assert.ok(shots[index].includes(trialPrompts['ABCD'.indexOf(id)]),id+' bound to a different prompt')
  }
  assert.equal(seen.size,8)
  for(const viewport of [{width:1280,height:720},{width:1460,height:940}]){
    await page.setViewportSize(viewport)
    const delta=await grid.evaluate((node:HTMLElement)=>{
      const scroll=node.parentElement!
      return Math.round(node.getBoundingClientRect().bottom-scroll.getBoundingClientRect().bottom)
    })
    assert.ok(delta<=0,'last carry button must fit: '+JSON.stringify(viewport)+' overflow '+delta)
  }
  console.log('PASS: 8 distinct swatches matched their submitted prompts; entire 2x2 fits at 1280x720 and 1460x940.')
  assert.equal(await grid.locator('img').count(),4)
  if(process.env.T8_PHOTO_QA)await dlg.screenshot({path:process.env.T8_PHOTO_QA+'/trial-result.png'})
  await b('放大试拍成片 D',grid).click()
  const zoom=page.getByRole('dialog',{name:'试拍成片 D · 第 2 份'})
  await zoom.getByRole('button',{name:'放大图片'}).click()
  await page.keyboard.press('Escape')
  await zoom.waitFor({state:'hidden'})
  await b('将 D 带回第 3 轮').click()
  await grid.waitFor({state:'hidden'})
  const adopted=await prompts()
  assert.deepEqual(adopted.map((v,i)=>v===frozen[i]?0:i+1).filter(Boolean),[3])
  assert.equal(await row(3).getByRole('checkbox').first().isChecked(),false)
  await b('撤销调整').click()
  assert.deepEqual(await prompts(),frozen)
  await page.setViewportSize({width:390,height:850})
  await b('分镜',row(3)).click()
  const edit3=page.getByRole('dialog',{name:'第 3 轮分镜'})
  assert.ok(await edit3.evaluate((n:HTMLElement)=>n.scrollWidth<=n.clientWidth+2))
  await b('取消',edit3).click()
  assert.ok(await dlg.evaluate((n:HTMLElement)=>n.scrollWidth<=n.clientWidth+2))
  assert.deepEqual(errors,[])
  console.log('PASS: source row #3, 8 mock outputs, 4 mapped thumbnails x 2 copies, apply D to #3 only, undo, mobile. No external requests.')
}catch(e){
  console.error((await page.locator('body').innerText()).slice(-850),errors)
  throw e
}finally{await browser.close()}
