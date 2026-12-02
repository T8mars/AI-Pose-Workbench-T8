const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const {spawn}=require('node:child_process')
const net=require('node:net')
const path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_MODULE)
const out=process.argv[2]||'dist'
const slots=['pose_atlas_custom_faces_v1','pose_atlas_custom_costumes_v1','pose_atlas_custom_poses_v1','pose_atlas_named_drafts_v1']
const port=()=>new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})
const store=(page,rows)=>page.evaluate(rows=>new Promise((done,fail)=>{
 const r=indexedDB.open('pose_atlas_studio_db',1)
 r.onupgradeneeded=()=>r.result.createObjectStore('kv_store')
 r.onerror=()=>fail(r.error)
 r.onsuccess=()=>{
  const db=r.result, tx=db.transaction('kv_store','readwrite')
  for(const [key,value] of Object.entries(rows))tx.objectStore('kv_store').put(value,key)
  tx.oncomplete=()=>{db.close();done()}
  tx.onerror=()=>{db.close();fail(tx.error)}
 }
}),rows)
const read=(page,keys)=>page.evaluate(keys=>new Promise((done,fail)=>{
 const r=indexedDB.open('pose_atlas_studio_db',1)
 r.onerror=()=>fail(r.error)
 r.onsuccess=()=>{
  const db=r.result, tx=db.transaction('kv_store','readonly')
  const req=keys.map(key=>tx.objectStore('kv_store').get(key))
  tx.oncomplete=()=>{db.close();done(req.map(x=>x.result??null))}
  tx.onerror=()=>{db.close();fail(tx.error)}
 }
}),keys)
async function main(){
 const p=await port(), base='http://127.0.0.1:'+p
 const run=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--strictPort','--port',p.toString(),'--outDir',out],{windowsHide:true,stdio:'pipe'})
 let browser
 let log=''
 run.stdout.on('data',bytes=>{log+=bytes});run.stderr.on('data',bytes=>{log+=bytes})
 try {
  for(let i=0;i<100&&!log.includes(base);i++) await new Promise(resolve=>setTimeout(resolve,100))
  assert.ok(log.includes(base),log)
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
  async function context(){
   const c=await browser.newContext({locale:'zh-CN',acceptDownloads:true})
   await c.route('https://**/*',r=>r.abort())
   await c.route(base+'/fixture',r=>r.fulfill({body:'<title>Personal backup fixture</title>',contentType:'text/html'}))
   const p=await c.newPage(); p.setDefaultTimeout(15000);await p.goto(base+'/fixture')
   return p
  }
  const source=await context()
  const image=await source.evaluate(()=>{
   const c=document.createElement('canvas');c.width=c.height=16
   const g=c.getContext('2d');g.fillStyle='#123456';g.fillRect(0,0,16,16)
   return c.toDataURL('image/png')
  })
  const ref={id:'fixture-personal-a',source:'upload',标题:'本机人像测试',发型名称:'本机人像测试',分区:'自定义脸谱',发长:'',宽:16,高:16,精选:false,热门:false,字节数:100,检索:'本机人像测试',原图:image,缩略图:image}
  const sourceDraft={id:'fixture-named',name:'换机草稿测试',updatedAt:42,revision:1,bytes:2000,draft:{
   recipe:{portrait:ref,costume:{id:'T8-ANY-PRIVATE-ASSET',source:'fan',原图:image},pose:null,extraImages:[{id:'x',name:'EXTRA-OMITTED',url:image}]},
   prompt:'保留背景颜色',options:{activeProvider:'gpt',models:{gpt:{model:'gpt-image-1',customModel:'',apiKey:'FAKE-PRIVATE-KEY'}},
     stylePreset:'插画',seedance:{},sendStitchedSheet:false,apiKey:'FAKE-PRIVATE-KEY'},
  }}
  await store(source,{
   [slots[0]]:[ref],[slots[3]]:[sourceDraft],
   'pose_atlas_fan_costumes_v1':[{id:'T8-ANY-PRIVATE-ASSET',source:'fan'}],
   'pose_atlas_history_v3':[{id:'HISTORY-MUST-NOT-EXPORT',createdAt:10,imageUrl:image,model:'fixture',provider:'gpt',prompt:'mock',recipeSummary:'mock'}],
   'pose_atlas_seedance_batch_v1':{marker:'TASK-MUST-NOT-EXPORT',batches:[],paused:false},
  })
  await source.goto(base+'/settings')
  const panel=source.locator('section').filter({has:source.getByRole('heading',{name:'个人换机包',exact:true})})
  try { await panel.getByText('自定义人像 (1)',{exact:false}).first().click() } catch (e) { console.error((await source.locator('body').innerText()).slice(0,1500)); throw e }
  await panel.getByRole('checkbox',{name:'本机人像测试',exact:true}).check()
  await panel.getByText('命名草稿 (1)',{exact:false}).first().click()
  await panel.getByRole('checkbox',{name:'换机草稿测试',exact:true}).check()
  const ready=source.waitForEvent('download')
  await panel.getByRole('button',{name:'导出已选个人资料',exact:true}).click()
  const file=await ready
  assert.match(file.suggestedFilename(),/\.t8personal\.zip$/)
  const bytes=await fs.readFile(await file.path())
  const zip=require('fflate').unzipSync(new Uint8Array(bytes))
  const manifest=JSON.parse(Buffer.from(zip['manifest.json']))
  assert.equal(manifest.assets.length,1)
  assert.equal(manifest.drafts.length,1)
  assert.ok(manifest.drafts[0].omittedRefs.includes('costume'))
  assert.match(manifest.drafts[0].refs.portrait.id,/fixture-personal/)
  const raw=JSON.stringify(manifest)
  for(const excluded of ['FAKE-PRIVATE-KEY','HISTORY-MUST-NOT-EXPORT','TASK-MUST-NOT-EXPORT','T8-ANY-PRIVATE-ASSET','EXTRA-OMITTED','data:image'])assert.ok(!raw.includes(excluded),excluded)
  const target=await context()
  await target.goto(base+'/settings')
  const targetPanel=target.locator('section').filter({has:target.getByRole('heading',{name:'个人换机包',exact:true})})
  const picker=target.waitForEvent('filechooser')
  await targetPanel.getByRole('button',{name:'导入个人换机 ZIP',exact:true}).click()
  await (await picker).setFiles({name:'personal.t8personal.zip',mimeType:'application/zip',buffer:bytes})
  await targetPanel.getByRole('checkbox',{name:/引用缺失时保留空槽/}).check()
  assert.ok((await read(target,slots)).every(a=>a===null), 'Preview must not change personal data')
  await target.evaluate(()=>{
   const original=IDBObjectStore.prototype.put
   window.__failDraftImport=true
   IDBObjectStore.prototype.put=function(value,key){
    if(key==='pose_atlas_named_drafts_v1'&&window.__failDraftImport) throw new DOMException('fixture full','QuotaExceededError')
    return original.call(this,value,key)
   }
  })
  await targetPanel.getByRole('button',{name:'确认导入个人资料',exact:true}).click()
  await targetPanel.getByText(/^未能完成导入/).waitFor()
  assert.ok((await read(target,slots)).every(a=>a===null), 'The asset write must roll back if the draft write fails')
  await target.evaluate(()=> {window.__failDraftImport=false})
  await targetPanel.getByRole('button',{name:'确认导入个人资料',exact:true}).click()
  await targetPanel.getByText(/^已导入 1 项素材和 1 份草稿/).waitFor()
  const restored=await read(target,slots)
  assert.equal(restored[0][0].原图,image)
  assert.equal(restored[3][0].draft.recipe.portrait.id,ref.id)
  assert.equal(restored[3][0].draft.recipe.costume,null)
  assert.equal(restored[3][0].draft.prompt,'保留背景颜色')
  await target.reload()
  await targetPanel.getByText('自定义人像 (1)',{exact:false}).first().waitFor()
  await targetPanel.locator('input[type=file]').setInputFiles({name:'personal.t8personal.zip',mimeType:'application/zip',buffer:bytes})
  await targetPanel.getByText(/重复 1，冲突 1/).waitFor()
  assert.equal(await targetPanel.getByRole('button',{name:'确认导入个人资料',exact:true}).isEnabled(),false)
  await targetPanel.getByRole('button',{name:'取消',exact:true}).click()
  await targetPanel.locator('input[type=file]').setInputFiles({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.from('bad archive')})
  await targetPanel.getByText('换机包校验失败，未修改本机素材。',{exact:true}).waitFor()
  assert.deepEqual(await read(target,slots),restored)
  console.log(JSON.stringify({portablePersonalImages:1,portableNamedDrafts:1,missingReferenceStayedEmpty:true,exclusions:true,previewDoesNotMutate:true,atomicRollbackOnFullStorage:true,duplicateSkipped:true,malformedZipUnchanged:true,stableAfterRestart:true}))
 }finally{await browser?.close();run.kill()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
