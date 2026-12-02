// Real Chromium on a loopback test build; every vendor URL is intercepted.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const net = require('node:net')
const phase = process.argv[2]
const dist = process.argv[3]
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
async function fixture(browser,base,{mode='ok', region='cn', full=false}={}) {
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1500,height:1000}})
  const page=await context.newPage()
  page.setDefaultTimeout(18000)
  await context.route('https://**/*',r=>r.abort())
  await context.route(base+'/fixture',r=>r.fulfill({contentType:'text/html',body:'<title>Loop fixture</title>'}))
  await context.addInitScript(({region,full})=>{
    if(!location.origin.startsWith('http://127.0.0.1:'))return
    if(!localStorage.getItem('pose_atlas_api_config_v3')) localStorage.setItem('pose_atlas_api_config_v3', JSON.stringify({
      activeProvider:region==='cn'?'runninghub-cn':'runninghub-global',
      providers:{'runninghub-cn':{apiKey:'test-cn'},'runninghub-global':{apiKey:'test-ai'}}
    }))
    if(full) localStorage.setItem('pose_atlas_safe_mode_v1','false')
  },{region,full})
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
  await page.getByRole('button',{name:'开始循环 · 3 轮',exact:true}).click()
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
  await waitFor(()=>log.includes('127.0.0.1:'+p),'Vite preview did not start: '+log)
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
  const {page,state,close}=await fixture(browser,base,{full:true})
  try{
   await page.getByRole('switch',{name:'循环生成（单并发）'}).click()
   if(phase==='BASELINE'||phase==='ROLLBACK'){
    assert.equal(await page.getByRole('button',{name:'指定姿势',exact:true}).count(),0)
    assert.equal(state.posts.length,0)
    console.log(JSON.stringify({phase,explicitPoseMode:false,submissions:0}))
    return
   }
   for (const [slot,id] of [['人像','T8-FACE-R4-001'],['服装','T8-STARTER-UTILITY-001']]){
     const result=await choose(page,slot,id)
     await result.dialog.getByRole('button',{name:'完成',exact:true}).click()
   }
   await page.getByRole('button',{name:'指定姿势',exact:true}).click()
   await page.getByRole('button',{name:'从图库加入姿势',exact:true}).click()
   const picker=page.getByRole('dialog',{name:'从图库加入姿势'})
   const names=[]
   for (const id of ['P080','P394','P397']){
    await picker.getByRole('textbox',{name:'搜索图库'}).fill(id)
    const card=picker.locator('button[title][aria-pressed]').first()
    await card.waitFor()
    names.push(await card.getAttribute('title'))
    await card.click()
    await picker.getByText('已加入 '+names.length+' 个姿势',{exact:true}).waitFor()
   }
   await picker.getByRole('button',{name:'完成',exact:true}).click()
   await page.getByRole('button',{name:'上移第 2 轮',exact:true}).click()
   const ordered=page.getByRole('region',{name:'指定姿势队列',exact:true}).getByRole('listitem')
   assert.match(await ordered.nth(0).innerText(),/P394/)
   assert.match(await ordered.nth(1).innerText(),/P080/)
   await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    window.__missingHistorySpace=true
    IDBObjectStore.prototype.put=function(value,key){
      if(key==='pose_atlas_history_v3' && window.__missingHistorySpace) throw new DOMException('Test ran out of space','QuotaExceededError')
      return put.call(this,value,key)
    }
   })
   await page.getByRole('button',{name:'开始循环 · 3 轮',exact:true}).click()
   await waitFor(()=>state.posts.length===1&&state.queries>0,'First ordered round never submitted')
   state.release=20
   await page.getByText('已出图 · 本机未保存',{exact:true}).waitFor()
   await page.getByAltText('已取回的成片',{exact:true}).evaluate(img=>img.decode())
   const saving=page.waitForEvent('download')
   await page.getByRole('link',{name:'另存这张成片',exact:true}).click()
   const download=await saving
   assert.match(download.suggestedFilename(),/^t8-recovered-1\.png$/)
   const file=await require('node:fs/promises').readFile(await download.path())
   assert.equal(file.subarray(1,4).toString(),'PNG')
   assert.equal(state.posts.length,1,'no new submits when downloading an unsaved result')
   await page.evaluate(()=>{window.__missingHistorySpace=false})
   const queriesBefore=state.queries
   await page.getByRole('button',{name:'查询原任务',exact:true}).click()
   await status(page,'1/3')
   assert.equal(state.posts.length,1)
   assert.ok(state.queries>queriesBefore)
   await page.getByRole('button',{name:'继续循环',exact:true}).click()
   await status(page,'3/3')
   assert.equal(state.posts.length,3)
   assert.equal(state.peak,1)
   assert.ok(state.posts[0].prompt.includes(names[1]))
   assert.ok(state.posts[1].prompt.includes(names[0]))
   assert.ok(state.posts[2].prompt.includes(names[2]))
   assert.deepEqual(state.errors,[])
   console.log(JSON.stringify({phase,explicitOrder:['P394','P080','P397'],rescueDownloadBytes:file.length,
    actualSubmissionsBeforeRecovery:1,actualSubmissionsAfterRecovery:1,finalTotal:3,maxConcurrent:1}))
  }finally{await close()}
 }finally{await browser?.close();proc.kill()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
