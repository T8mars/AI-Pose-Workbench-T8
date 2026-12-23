// Packaged Electron, isolated profile. Native confirmations are intercepted only
// in this disposable process; no generation endpoint / user session is used.
const { _electron }=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const fs=require('node:fs'),path=require('node:path'),net=require('node:net')
const assert=require('node:assert/strict')
const fixture=require('./studio-local-fixture.cjs')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const dir=fs.mkdtempSync(path.join(process.env.T8_PHOTO_QA||require('node:os').tmpdir(),'health-'))
const exe=path.resolve(process.env.T8_TEST_EXE||'release-local/win-unpacked/AI 写真创作工作台.exe')
const output=path.join(dir,'check.json')
async function run(){
 await new Promise((resolve,reject)=>{
  const s=net.createServer()
  s.on('error',reject);s.listen(4273,'127.0.0.1',()=>s.close(resolve))
 })
 const app=await _electron.launch({executablePath:exe,args:['--user-data-dir='+dir,'--headless','--disable-gpu','--lang=zh-CN','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],timeout:26000})
 try {
  const page=await app.firstWindow({timeout:16000})
  page.setDefaultTimeout(12500)
  await app.evaluate(({BrowserWindow,dialog,app},output)=>{
   const window=BrowserWindow.getAllWindows()[0]
   globalThis.__events=[]
   globalThis.__posts=[]
   globalThis.__native=0
   window.webContents.session.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,cb)=>{
     const u=new URL(d.url)
     if(d.method==='POST')globalThis.__posts.push(u.pathname)
     cb({cancel:d.method==='POST'||(u.protocol.startsWith('http')&&u.origin!=='http://127.0.0.1:4273')})
   })
   dialog.showSaveDialog=async()=>({filePath:output,canceled:false})
   dialog.showMessageBox=async(...args)=>{
    const opt=args.at(-1)
    globalThis.__events.push([opt.message,opt.buttons])
    return {response:opt.buttons?.includes('低内存恢复')?1:0}
   }
   window.webContents.on('render-process-gone',()=>globalThis.__native++)
   if(app.getPath('userData').toLowerCase().replaceAll('\\','/')!==output.slice(0,Math.max(output.lastIndexOf('/'),output.lastIndexOf('\\'))).toLowerCase().replaceAll('\\','/'))throw Error('Unsafe profile')
  },output)
  if(page.url().includes('setup.html')) await page.locator('#starter').click()
  const editor=page.getByRole('textbox',{name:'提示词编辑器'})
  await editor.waitFor()
  await page.waitForTimeout(250)
  await page.evaluate(fixture)
  await page.reload()
  await page.waitForFunction(()=>document.querySelector('textarea[aria-label="提示词编辑器"]')?.value.includes('人物'))
  await page.getByRole('button',{name:/^发型设置/}).click()
  await page.locator('#hair-design-panel').getByRole('combobox',{name:'发型款式',exact:true}).selectOption('低马尾')
  const text='测试异常恢复·不允许出现在诊断中'
  await editor.fill(text)
  const readPrompt=async()=>page.evaluate(()=>new Promise((ok,fail)=>{
    const db=indexedDB.open('pose_atlas_studio_db',1)
    db.onsuccess=()=>{const get=db.result.transaction('kv_store').objectStore('kv_store').get('pose_atlas_draft_prompt_v1')
      get.onsuccess=()=>{ok(get.result);db.result.close()};get.onerror=fail}
  }))
  for(let i=0;i<60&&await readPrompt()!==text;i++)await sleep(90)
  assert.equal(await readPrompt(),text)
  await page.getByRole('button',{name:'发型试戴',exact:true}).click()
  await page.getByRole('button',{name:'保存本组为待提交',exact:true}).click()
  await page.locator('#hair-design-panel').getByText('已存为待提交，未调用生成接口。',{exact:true}).waitFor()
  const inspect=async()=>new Promise((ok,fail)=>{
    const req=indexedDB.open('pose_atlas_studio_db',1)
    req.onsuccess=()=>{
      const tx=req.result.transaction('kv_store')
      const kv=tx.objectStore('kv_store')
      const q=kv.get('pose_atlas_seedance_batch_v1'), d=kv.get('pose_atlas_draft_options_v1'), r=kv.get('pose_atlas_recipe_v3')
      tx.oncomplete=()=>{
        const items=q.result?.batches.at(-1)?.items||[]
        ok({style:d.result?.hair?.style, slots:[r.result?.portrait?.id,r.result?.costume?.id,r.result?.pose?.id],
          jobs:items.map(i=>[i.id,i.status,i.variant?.snapshot?.settings?.hair?.style,Boolean(i.confirmation)])})
        req.result.close()
      }
      tx.onabort=fail
    }
    req.onerror=fail
  })
  const queued=await page.evaluate(inspect)
  assert.equal(queued.style,'低马尾')
  assert.deepEqual(queued.slots,['face','cloth','pose'])
  assert.equal(queued.jobs.length,4)
  assert(queued.jobs.every(i=>i[1]==='queued'&&!i[3]))
  const result=await page.evaluate(async()=>{
    const health=window.workbenchHealth
    return [await health.status(),await health.clearHttp().then(()=>false,()=>true),await health.exportReport().then(()=>false,()=>true)]
  })
  console.log('Before crash',result)
  assert(result[0]?.rendererMiB>1&&result[1]&&result[2])
  const after=await app.evaluate(async({BrowserWindow})=>{
   const w=BrowserWindow.getAllWindows()[0]
   const c=w.webContents
   const before=c.getOSProcessId()
   c.forcefullyCrashRenderer()
   for(let i=0;i<130;i++){
    await new Promise(r=>setTimeout(r,100))
    if(globalThis.__native>0&&!c.isCrashed()&&c.getOSProcessId()&&c.getOSProcessId()!==before&&!c.isLoading()&&c.getURL().endsWith('/studio'))break
   }
   return {events:globalThis.__events,crashes:globalThis.__native,before,after:c.getOSProcessId(),url:c.getURL()}
  })
  console.log('Real renderer crash and native recovery:',after)
  assert.equal(after.crashes,1);assert.notEqual(after.before,after.after)
  assert(after.events.some(([,buttons])=>buttons.includes('导出诊断')))
  // The inspector attached to the old renderer may disconnect. Query the new
  // document via the Electron main process, not the old Playwright session.
  const recovered=await app.evaluate(async({BrowserWindow})=>{
   const c=BrowserWindow.getAllWindows()[0].webContents
   for(let i=0;i<100;i++){
    const v=await c.executeJavaScript("document.querySelector('textarea[aria-label=\"提示词编辑器\"]')?.value")
    if(v)return {v,status:await c.executeJavaScript("window.workbenchHealth.status()"),posts:globalThis.__posts}
    await new Promise(r=>setTimeout(r,100))
   }
  })
  assert.equal(recovered?.v,text)
  const retained=await app.evaluate(({BrowserWindow},code)=>BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code),'('+inspect.toString()+')()')
  assert.deepEqual(retained,queued)
  console.log('Restored slots:',retained.slots.join('/'),'hair:',retained.style,'unchanged held queue:',retained.jobs.length)
  assert(recovered.status.recovered && recovered.status.lightSession)
  assert.deepEqual(recovered.posts,[])
  console.log('Draft restored. Low-memory recovery. POST count',recovered.posts.length)
  await app.evaluate(async({BrowserWindow})=>{
   const c=BrowserWindow.getAllWindows()[0].webContents
   await c.loadURL('http://127.0.0.1:4273/performance')
   await c.executeJavaScript("window.workbenchHealth.exportReport()")
   await c.executeJavaScript("window.workbenchHealth.clearHttp()")
  })
  const report=fs.readFileSync(output,'utf8')
  assert(!report.includes(text)&&!report.includes('http:')&&!/apiKey|Users\\|[A-Z]:\\/i.test(report))
  const log=JSON.parse(report)
  assert(log.events.length>0&&log.samples.length>0)
  console.log('Sanitized report, anonymous events=',log.events.length, 'samples=',log.samples.length)
  console.log('OK',JSON.stringify(await app.evaluate(({app})=>({version:app.getVersion(),packaged:app.isPackaged}))))
 }finally{await app.close().catch(()=>{})}
}
run().catch(err=>{console.error(err);process.exitCode=1})
