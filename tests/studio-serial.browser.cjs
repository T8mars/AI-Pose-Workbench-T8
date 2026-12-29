// Real Chromium on a loopback test build; every vendor URL is intercepted.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const net = require('node:net')
const phase = process.argv[2] || 'MODIFIED'
const dist = process.argv[3] || 'dist'
const availablePort=()=>new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{ const p=s.address().port; s.close(()=>resolve(p)) })})
const resultUrl = 'https://rh-images.xiaoyaoyou.com/fixture/output/result.png'
const status = async (page, value) => page.getByText('已完成 '+value, {exact:true}).waitFor({timeout:24000})
const choose = async (page, slot, id) => {
  await page.getByRole('button',{name:'浏览'+slot+'图库',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'从图库选择'})
  assert.equal(await dialog.getByRole('tab',{name:slot,exact:true}).getAttribute('aria-selected'),'true')
  await dialog.getByRole('textbox',{name:'搜索图库'}).fill(id)
  const card=dialog.locator('button[title][aria-pressed]').first()
  await card.waitFor()
  const title=await card.getAttribute('title')
  await card.click()
  await card.and(dialog.locator('button[aria-pressed="true"]')).waitFor()
  return {dialog,title}
}
async function fixture(browser,base,{mode='ok', region='cn'}={}) {
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1500,height:1000}})
  const page=await context.newPage()
  page.setDefaultTimeout(18000)
  await context.route('https://**/*',r=>r.abort())
  // Mirror the packaged starter mode. This test needs only the verified built-in
  // catalog, not a separate user's "img" and "thumbs" download.
  await context.route(base+'/data/**',r=>r.fulfill({json:[]}))
  if(mode==='pressure')await context.addInitScript(()=>{
    const listeners=new Set()
    window.testPressure=pressure=>listeners.forEach(fn=>fn({at:Date.now(),pressure,rendererMiB:3650}))
    window.workbenchHealth={takeFresh:async()=>false,status:async()=>null,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)}}
  })
  await context.route(base+'/fixture',r=>r.fulfill({contentType:'text/html',body:'<title>Loop fixture</title>'}))
  await context.addInitScript(({region})=>{
    if(!location.origin.startsWith('http://127.0.0.1:'))return
    if(!localStorage.getItem('pose_atlas_api_config_v3')) localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({
      activeProvider:region==='cn'?'runninghub-cn':'runninghub-global',
      providers:{'runninghub-cn':{apiKey:'test-cn'},'runninghub-global':{apiKey:'test-ai'}}
    }))
  },{region})
  await page.goto(base+'/fixture')
  const png=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=48
    const v=c.getContext('2d');v.fillStyle='#296fcd';v.fillRect(0,0,48,48);return c.toDataURL().split(',')[1]}),'base64')
  const state={posts:[],uploads:0,peak:0,running:new Map(),finished:new Set(),release:0,mode,queries:0,errors:[]}
  page.on('pageerror',e=>state.errors.push(String(e)))
  await context.route(base+'/api/proxy',async r=>{
    const q=r.request(), u=new URL(q.headers()['x-target-url'])
    if(u.href===resultUrl) return r.fulfill({contentType:'image/png',body:png})
    assert.equal(u.hostname,region==='cn'?'www.runninghub.cn':'www.runninghub.ai')
    assert.equal(q.headers().authorization,'Bearer test-'+(region==='cn'?'cn':'ai'))
    if(u.pathname==='/api/webapp/apiCallDemo') return r.fulfill({json:{code:0,data:{nodeInfoList:[
      {nodeId:'1',fieldName:'prompt',fieldType:'STRING'}, ...['8','9','10'].map(nodeId=>({nodeId,fieldName:'image',fieldType:'IMAGE'})),
    ]}}})
    if(u.pathname==='/openapi/v2/media/upload/binary') return r.fulfill({json:{code:0,data:{fileName:'openapi/ref-'+(++state.uploads)+'.png'}}})
    if(u.pathname==='/task/openapi/ai-app/run'){
      const {nodeInfoList}=q.postDataJSON(), i=state.posts.length+1
      const taskId='210000000000000000'+i
      state.posts.push({i, taskId, prompt:nodeInfoList[0].fieldValue, refs:nodeInfoList.slice(1).map(n=>n.fieldValue)})
      if(i===2&&mode==='421') return r.fulfill({status:200,json:{code:421,message:'test only'}})
      if(i===2&&mode==='unknown') return r.fulfill({status:503,json:{}})
      state.running.set(taskId,i)
      state.peak=Math.max(state.peak,state.running.size)
      return r.fulfill({json:{code:0,data:{taskId}}})
    }
    assert.equal(u.pathname,'/openapi/v2/query')
    const {taskId}=q.postDataJSON()
    const accepted=state.posts.find(p=>p.taskId===taskId)
    assert.ok(accepted,taskId)
    state.queries++
    if(state.release<accepted.i) return r.fulfill({json:{status:'RUNNING'}})
    state.running.delete(taskId)
    state.finished.add(taskId)
    return r.fulfill({json:{status:'SUCCESS',results:[{url:resultUrl,outputType:'png'}]}})
  })
  await page.goto(base+'/studio')
  return {page,state,close:()=>context.close()}
}
async function start(page,{everySlot=false}={}) {
  await page.getByRole('switch',{name:'循环生成（单并发）'}).click()
  if(everySlot){
    const group=page.getByRole('group',{name:'每轮换样'})
    await group.getByRole('checkbox',{name:/人像/}).check()
    await group.getByRole('checkbox',{name:/服装/}).check()
  }
  await page.getByRole('button',{name:'核对 3 个任务',exact:true}).click()
  await page.getByRole('button',{name:'确认提交 3 项',exact:true}).click()
}
async function waitFor(test,message){
  for(let i=0;i<120;i++){if(test()) return;await sleep(150)}
  throw new Error(message)
}
async function main(){
 const p=await availablePort(),base='http://127.0.0.1:'+p
 const proc=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(p),'--strictPort','--outDir',dist],
   {stdio:['ignore','pipe','pipe'],windowsHide:true})
 let log='', browser
 proc.stdout.on('data',b=>{log+=b});proc.stderr.on('data',b=>{log+=b})
 try{
  await waitFor(()=>log.includes('127.0.0.1:'+p),'Vite preview was not ready: '+log)
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
  if(phase==='BASELINE'||phase==='ROLLBACK'){
    const {page,state,close}=await fixture(browser,base)
    await page.getByRole('button',{name:'从图库选择',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'浏览姿势图库',exact:true}).count(),0)
    assert.equal(await page.getByRole('switch',{name:'循环生成（单并发）'}).count(),0)
    assert.equal(state.posts.length,0)
    console.log(phase+' legacy form found; 0 slot shortcuts, 0 serial controls, 0 API submissions')
    await close()
    return
  }
  {
   const {page,state,close}=await fixture(browser,base)
   const pose=await choose(page,'姿势','P080')
   await pose.dialog.getByRole('button',{name:'完成选图',exact:true}).click()
   await page.getByRole('button',{name:'清除姿势参考图',exact:true}).waitFor()
   const newPose=await choose(page,'姿势','P394')
   assert.notEqual(newPose.title,pose.title)
   state.release=1
   assert.equal(await newPose.dialog.getByRole('button',{name:'完成并生成',exact:true}).count(),0)
   await newPose.dialog.getByRole('button',{name:'完成选图',exact:true}).click()
   await newPose.dialog.waitFor({state:'hidden'})
   assert.equal(state.posts.length,0)
   await page.getByRole('button',{name:'生成角色图',exact:true}).click()
   await status(page,'1/1')
   assert.equal(state.posts.length,1)
   assert.ok(state.posts[0].prompt.includes(newPose.title))
   console.log('Quick picker opens pose tab without deleting the old pose; Only explicit Generate submits the newly chosen pose, exactly once.')
   await close()
  }
  for(const which of ['hair','pressure']){
   const {page,state,close}=await fixture(browser,base,{mode:which})
   const face=await choose(page,'人像','T8-FACE-R4-001')
   await face.dialog.getByRole('button',{name:'完成选图',exact:true}).click()
   await page.getByRole('button',{name:/^发型设置/}).click()
   await page.getByRole('button',{name:'发型试戴',exact:true}).click()
   const panel=page.locator('#hair-design-panel')
   await panel.getByRole('button',{name:'清空选择',exact:true}).click()
   const wanted=['高马尾','低马尾','法式大波浪']
   for(const name of wanted)await panel.getByRole('button',{name,exact:true}).click()
   page.once('dialog',dlg=>dlg.dismiss())
   await panel.getByRole('button',{name:'开始试戴',exact:true}).click()
   assert.equal(state.posts.length,0)
   page.once('dialog',dlg=>dlg.accept())
   await panel.getByRole('button',{name:'开始试戴',exact:true}).click()
   await waitFor(()=>state.posts.length===1&&state.queries>0,'Hair comparison did not start')
   if(which==='pressure'){
     await page.evaluate(()=>window.testPressure('critical'))
     await page.getByText('已暂停新提交，已有任务仍可查询。',{exact:true}).waitFor()
     await page.getByRole('button',{name:'允许新提交',exact:true}).first().waitFor()
     state.release=3
     await status(page,'1/3')
     await page.evaluate(()=>window.testPressure('normal'))
     await sleep(600)
     assert.equal(state.posts.length,1)
     assert.equal(state.finished.size,1)
     console.log('Critical pressure finished one mock receipt and left two shots unsent after pressure returned to normal.')
   }else{
     state.release=3
     await status(page,'3/3')
     assert.equal(state.posts.length,3)
     assert.equal(state.peak,1)
     for(const [index,req] of state.posts.entries())assert(req.prompt.includes('发型为'+wanted[index]))
     console.log('Mock hair trial: cancellation = zero jobs, confirmed 3/3 different hairstyles, peak one task.')
   }
   assert.deepEqual(state.errors,[])
   await close()
  }
  for(const which of ['ok','421','unknown','reload','stop']){
   const {page,state,close}=await fixture(browser,base,{mode:which,region:which==='421'?'ai':'cn'})
   const first=await choose(page,'姿势','P080')
   await first.dialog.getByRole('button',{name:'完成选图',exact:true}).click()
   if(which==='ok'){
    for(const [slot,id] of [['人像','T8-FACE-R4-001'],['服装','T8-OUTFIT-R2-898']]){
     const selected=await choose(page,slot,id)
     await selected.dialog.getByRole('button',{name:'完成选图',exact:true}).click()
    }
   }
   await start(page,{everySlot:which==='ok'})
   await waitFor(()=>state.posts.length===1&&state.queries>0,'First serial request never arrived')
   assert.ok(state.posts[0].prompt.includes(first.title))
   await sleep(350)
   assert.equal(state.posts.length,1)
   assert.equal(state.uploads,which==='ok'?3:1)
   if(which==='stop'){
    page.once('dialog', dlg=>dlg.accept())
    await page.getByRole('button',{name:'结束循环',exact:true}).click()
    state.release=9
    await status(page,'1/3')
    assert.equal(state.posts.length,1)
    console.log('Stop: unsent rounds cancelled, the already accepted result was still tracked and saved.')
   }else if(which==='reload'){
    await page.reload({waitUntil:'domcontentloaded'})
    state.release=9
    await status(page,'1/3')
    await page.getByRole('button',{name:'继续循环',exact:true}).waitFor()
    assert.equal(state.posts.length,1)
    await page.getByRole('button',{name:'继续循环',exact:true}).click()
    await status(page,'3/3')
    assert.equal(state.posts.length,3)
    console.log('Reload: accepted task only is tracked; remaining rounds wait for explicit Continue.')
   }else{
    state.release=1
    await waitFor(()=>state.posts.length>=2,'Second round did not follow saved result')
    if(which==='ok'){
     await status(page,'1/3')
     assert.equal(state.peak,1);assert.equal(state.posts.length,2)
     state.release=2
     try { await waitFor(()=>state.posts.length===3,'Third round did not follow saved result') } catch(e) { console.error(JSON.stringify(state)); console.error((await page.locator('main').innerText()).slice(-6000)); throw e }
     await status(page,'2/3')
     state.release=3
     await status(page,'3/3')
     assert.equal(new Set(state.posts.map(v=>v.prompt)).size,3)
     assert.deepEqual(state.posts.map(v=>v.refs.length),[3,3,3])
     assert.equal(state.uploads,9)
     for(let i=0;i<3;i++) assert.equal(new Set(state.posts.map(p=>p.refs[i])).size,3)
     assert.equal(state.peak,1)
     console.log('Normal loop: three different reference combinations, 3/3 saved; maximum one accepted RunningHub task at any moment.')
    }else{
     await page.getByText('循环已暂停；先处理当前轮，不会自动重试或跳过。',{exact:true}).waitFor()
     const visible=which==='421'?'错误码 421':'待确认任务'
     await page.getByText(visible,{exact:which!=='421'}).first().waitFor()
     await sleep(450)
     assert.equal(state.posts.length,2);assert.equal(state.peak,1)
     assert.equal(await page.getByRole('checkbox',{name:'选择任务 #3',exact:true}).count(),1)
     console.log(which+': second request stops the loop; third stays locally queued, no automatic retry.')
    }
   }
   assert.deepEqual(state.errors,[])
   await close()
  }
 }finally{
  await browser?.close()
  proc.kill()
 }
}
main().catch(e=>{console.error(e);process.exitCode=1})
