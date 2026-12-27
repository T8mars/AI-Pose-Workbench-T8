// Locally generated color chips stand in for every input. No upstream traffic.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const base = process.env.STUDIO_TEST_URL!
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({headless:true, executablePath: process.env.BROWSER_EXECUTABLE})
try {
  const page = await browser.newPage({locale:'zh-CN', viewport:{width:1440,height:960},serviceWorkers:'block'})
  page.setDefaultTimeout(7900)
  const errors:string[] = []
  const images:string[] = []
  const requests:Record<string,any>[] = []
  const resultURL = 'https://media.seedance.nz/final.png'
  let data:Buffer[]
  page.on('pageerror',(err:Error)=>errors.push(err.message))
  await page.route('**/*', async (route:any)=>{
    const request=route.request()
    const url=new URL(request.url())
    if (url.origin !== base) {errors.push(url.hostname);return route.abort()}
    if(url.pathname==='/fixture')return route.fulfill({body:'<html></html>',contentType:'text/html'})
    if(url.pathname.startsWith('/data/'))return route.fulfill({json:[]})
    if(url.pathname==='/api/proxy') {
      const dest=request.headers()['x-target-url']
      if(dest===resultURL) return route.fulfill({body:data[2],contentType:'image/png'})
      if(dest.endsWith('/v1/files/upload')){
        const bytes=request.postDataBuffer()
        const idx=data.findIndex(item=>bytes?.includes(item))
        const ref='https://media.seedance.nz/ref-'+idx+'.png'
        images.push(ref)
        return route.fulfill({json:{url:ref}})
      }
      if(request.method()==='POST' && dest.endsWith('/v1/image/generations')){
        requests.push(request.postDataJSON())
        return route.fulfill({json:{task_id:'test-color-chips-'+requests.length}})
      }
      if(dest.includes('/test-color-chips-'))return route.fulfill({json:{data:{status:'SUCCESS',result_url:resultURL}}})
      errors.push('unexpected proxy request')
      return route.abort()
    }
    if(request.method()!=='GET') {errors.push('unexpected upload');return route.abort()}
    return route.continue()
  })
  await page.goto(base+'/fixture')
  const pngs=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=144
    const ctx=canvas.getContext('2d')!
    const data=['#195290','#30966c','#925408','#af1819','#667788','#224466','#482244','#30531c','#5f6639'].map(color=>{
      ctx.fillStyle=color
      ctx.fillRect(0,0,144,144)
      return canvas.toDataURL()
    })
    const image=data.map((src,idx)=>({id:'chip-'+idx,source:'upload',原图:src,缩略图:src,宽:144,高:144,检索:'chip-'+idx}))
    const portrait={...image[3],标题:'OLD_FACE',分区:'上传',发型名称:'OLD_FACE',发长:''}
    const costume={...image[4],服装名称:'OLD_CLOTH',分类:'上传',标签:[],关键词:'OLD_CLOTH',预览图:data[4]}
    const pose={...image[1],姿势名称:'POSE_ONLY',体系:'上传',分类:'上传',姿势编号:'',角度:''}
    localStorage.pose_atlas_api_config_v3=JSON.stringify({providers:{seedance:{apiKey:'fixture-only',baseUrl:'https://www.zzai.app'}}})
    localStorage.pose_atlas_recipe_v3=JSON.stringify({portrait,costume,pose,extraImages:[]})
    return data
  })
  data=pngs.map((s:string)=>Buffer.from(s.split(',')[1],'base64'))
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.goto(base+'/studio')
  await page.getByText('OLD_FACE',{exact:true}).first().waitFor()
  await page.locator('textarea').first().fill('BEFORE_MIX 图3和图4')
  await button('角色设定库').click()
  await page.locator('[role=dialog] input[type=file]').last().setInputFiles({name:'sheet.png',mimeType:'image/png',buffer:data[0]})
  await button('返回自由组合').waitFor()
  await page.reload()
  await button('返回自由组合').waitFor()
  assert.equal(images.length,0)
  assert.equal(requests.length,0)
  await button('从图库选择').first().click()
  assert.equal(await page.locator('[role=dialog] [role=tab]').count(),1)
  await page.keyboard.press('Escape')
  await page.locator('[role=dialog]').waitFor({state:'detached'})
  const generate = button('生成角色图')
  await generate.waitFor()
  if(await generate.isDisabled())console.log('preflight',errors,(await page.locator('body').innerText()).slice(-700))
  await generate.click()
  try { await page.getByText('已完成 1/1',{exact:true}).waitFor() } catch(e) {
    console.error('requests',images,requests.length,errors,(await page.locator('body').innerText()).slice(-650))
    throw e
  }
  assert.equal(requests.length,1)
  assert.deepEqual(images,[0,1].map(i=>'https://media.seedance.nz/ref-'+i+'.png'))
  assert.deepEqual(requests[0].images,images)
  assert.ok(/图1.*设定卡/.test(requests[0].prompt)&&/图2.*动作/.test(requests[0].prompt))
  const saved=await page.evaluate(()=>new Promise<string>((ok,fail)=>{
    const req=indexedDB.open('pose_atlas_studio_db',1)
    req.onerror=fail
    req.onsuccess=()=>{
      const conn=req.result
      const history=conn.transaction('kv_store').objectStore('kv_store').get('pose_atlas_history_v3')
      history.onsuccess=()=>{ok(JSON.stringify(history.result));conn.close()}
      history.onerror=fail
    }
  }))
  assert.ok(saved.includes('sheet.png'))
  // An inactive ComfyUI template has a static node title "图3". Check image
  // numbering in sent/stored prompts and references, not that unrelated template.
  const output=JSON.parse(saved)[0]
  assert.doesNotMatch(JSON.stringify([requests,output.prompt,output.snapshot.prompt,output.snapshot.recipe]),/图3|图4/)
  const old = /.{0,40}(?:BEFORE_MIX|OLD_FACE|OLD_CLOTH|fixture-only).{0,40}/g
  for(const [place,text] of [['request',JSON.stringify(requests)],['history',saved]]) {
    const matches=text.match(old)
    assert.equal(matches,null,place+' '+JSON.stringify(matches?.slice(0,8)))
  }
  assert.ok(!saved.includes(pngs[3])&&!saved.includes(pngs[4]))
  // Add four synthetic upload records without touching the original three references.
  await page.evaluate(async(urls:string[])=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('pose_atlas_studio_db',1)
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction('kv_store','readwrite')
    tx.objectStore('kv_store').put(urls.map((url,i)=>({
      id:'sample-'+i,姿势名称:'SAMPLE_'+i,体系:'上传',分类:'上传',姿势编号:'',角度:'',source:'upload',
      宽:144,高:144,原图:url,缩略图:url,检索:'SAMPLE_'+i,
    })),'pose_atlas_custom_poses_v1')
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },pngs.slice(5))
  await page.reload()
  await button('设定卡连拍').first().click()
  const director=page.getByRole('dialog',{name:'写真导演',exact:true})
  await director.getByLabel('姿势换样方式').selectOption('custom')
  await director.getByRole('button',{name:'姿势候选范围',exact:true}).click()
  const picker=page.getByRole('dialog',{name:'姿势候选范围',exact:true})
  const order=[2,0,3,1]
  for(const i of order)await picker.getByTitle('SAMPLE_'+i,{exact:true}).click()
  await button('完成选择').click()
  await director.getByLabel('顺序执行').check()
  await button('预览计划').click()
  await director.locator('article').nth(3).waitFor()
  assert.equal(await director.locator('article').count(),4)
  assert.equal(requests.length,1)
  await button('提交所选').click()
  await button('确认提交').click()
  await director.waitFor({state:'hidden'})
  await page.getByText('已完成 4/4',{exact:true}).waitFor({timeout:18000})
  assert.equal(requests.length,5)
  requests.slice(1).forEach((request,i)=>{
    assert.deepEqual(request.images,[0,5+order[i]].map(index=>'https://media.seedance.nz/ref-'+index+'.png'))
    assert.match(request.prompt,/图1.*设定卡/)
    assert.match(request.prompt,/图2.*动作/)
    assert.doesNotMatch(request.prompt,/BEFORE_MIX|OLD_FACE|OLD_CLOTH|图3|图4/)
  })
  console.log('PASS: 4 ordered sheet shots used exactly [sheet,pose] in the selected order 2,0,3,1; no extra references.')
  await button('返回自由组合').click()
  await page.getByText('OLD_CLOTH',{exact:true}).first().waitFor()
  assert.equal(await page.locator('textarea').first().inputValue(),'BEFORE_MIX 图3和图4')
  assert.deepEqual(errors,[])
  console.log('PASS sheet + pose, only 2 ordered raster uploads per mock task. No old face, outfit or handwritten text in request/history. Original mix restored. External requests: 0.')
} finally { await browser.close() }
