// Short structural A/B smoke test. A working-set sample is NOT a leak test.
// No user profiles, internet, real photos, paid calls, or manual recovery clicks.
const {_electron}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict'), fs=require('node:fs'), net=require('node:net'), path=require('node:path')
const exe=path.resolve(process.env.T8_TEST_EXE||'release-local/win-unpacked/AI 写真创作工作台.exe')
const profile=fs.mkdtempSync(path.join(process.env.T8_PHOTO_QA||require('node:os').tmpdir(),'memory-'))
const base='http://127.0.0.1:4273'
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function launch(){
  await new Promise((ok,fail)=>{
    const s=net.createServer()
    s.on('error',fail);s.listen(4273,'127.0.0.1',()=>s.close(ok))
  })
  const app=await _electron.launch({executablePath:exe,timeout:22000,args:['--headless','--disable-gpu','--lang=zh-CN','--user-data-dir='+profile,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  try{
    const page=await app.firstWindow({timeout:15000})
    page.setDefaultTimeout(12000)
    const version=await app.evaluate(({app,BrowserWindow},profile)=>{
      if(app.getPath('userData').replaceAll('\\','/').toLowerCase()!==profile.replaceAll('\\','/').toLowerCase())throw Error('Not isolated')
      globalThis.__writes=0
      const c=BrowserWindow.getAllWindows()[0].webContents
      c.session.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,cb)=>{
        const u=new URL(d.url)
        if(d.method==='POST')globalThis.__writes++
        cb({cancel:d.method==='POST'||(['http:','https:'].includes(u.protocol)&&u.hostname!=='127.0.0.1')})
      })
      return app.getVersion()
    },profile)
    if(page.url().includes('/setup.html'))await page.locator('#starter').click()
    await page.getByRole('textbox',{name:'提示词编辑器'}).waitFor()
    return {app,page,version}
  }catch(e){await app.close().catch(()=>{});throw e}
}
async function seed(){
  const {app,page}=await launch()
  try{
   await delay(400)
   const fixture=await page.evaluate(async ()=>{
   const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('pose_atlas_studio_db',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv_store');q.onerror=reject;q.onsuccess=()=>resolve(q.result)})
   const canvas=document.createElement('canvas'); canvas.width=1536; canvas.height=2048
   const ctx=canvas.getContext('2d');const records=[]
   let state=7,rand=()=>((state=Math.imul(1664525,state)+1013904223|0)>>>0)/4294967296
   for(let i=0;i<12;i++){
     ctx.fillStyle='rgb(46,104,100)';ctx.fillRect(0,0,1536,2048)
     for(let j=0;j<6100;j++){ctx.fillStyle='hsl('+i*28+' 64% '+Math.floor(rand()*100)+'%)';ctx.fillRect(rand()*1536,rand()*2048,2+rand()*48,2+rand()*48)}
     const imageUrl=canvas.toDataURL('image/jpeg',.91)
     records.push({id:'t8-test-'+i,recipeSummary:'内存测试'+i,provider:'seedance',model:'fixture',createdAt:1000+i,retained:i===0,prompt:'模拟'+i,imageUrl})
   }
   canvas.width=canvas.height=1
   const hash=async url=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await (await fetch(url)).arrayBuffer()))).map(i=>i.toString(16).padStart(2,'0')).join('')
   const sha=await hash(records[0].imageUrl)
   const tx=db.transaction('kv_store','readwrite'),kv=tx.objectStore('kv_store')
   kv.put(records,'pose_atlas_history_v3');kv.put('测试保存文字','pose_atlas_draft_prompt_v1')
   await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=fail});db.close()
   return {count:records.length,chars:JSON.stringify(records).length,sha}
 })
   assert.equal(fixture.count,12)
   return fixture
  }finally{await app.close()}
}
async function main(){
 const seedData=await seed()
 const {app,page,version}=await launch()
 try{
    const rows=[]
    const measure=async(label)=>{
      await delay(450)
      const metrics=await app.evaluate(({app,BrowserWindow})=>{
        const c=BrowserWindow.getAllWindows()[0].webContents
        const m=app.getAppMetrics().find(v=>v.pid===c.getOSProcessId()).memory
        return {rss:Math.round(m.workingSetSize/1024),peak:Math.round(m.peakWorkingSetSize/1024),private:Math.round(m.privateBytes/1024),writes:globalThis.__writes}
      })
      const images=await page.locator('button[aria-label^="查看生成记录"] img').evaluateAll(images=>({
        originals:images.filter(x=>x.naturalWidth===1536).length,shown:images.filter(x=>x.naturalWidth).length
      }))
      assert.equal(metrics.writes,0)
      rows.push({label,...metrics,...images})
    }
    assert.equal(await page.getByRole('textbox',{name:'提示词编辑器'}).inputValue(),'测试保存文字')
    await measure('studio')
    await page.goto(base+'/history')
    const first=page.getByRole('button',{name:'查看生成记录：内存测试0',exact:true})
    const last=page.getByRole('button',{name:'查看生成记录：内存测试11',exact:true})
    await first.waitFor()
    await page.waitForFunction(()=>document.querySelector('button[aria-label^="查看生成记录"] img')?.naturalWidth>0)
    await measure('history')
    for(let i=1;i<=4;i++){
      await first.click()
      const img=page.getByRole('dialog').locator('img[alt="生成结果"]').first()
      await img.waitFor()
      const sizes=await img.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]})
      assert.deepEqual(sizes,[1536,2048])
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').first().waitFor({state:'hidden'})
      await last.scrollIntoViewIfNeeded();await delay(120)
      await first.scrollIntoViewIfNeeded();await measure('view-'+i)
    }
    const lastRow=rows.at(-1)
    console.log('INPUT',JSON.stringify(seedData))
    console.log('DETAIL',JSON.stringify(rows))
    console.log('SUMMARY',JSON.stringify({version,unit:'MiB',rssAtHistory:rows[1].rss,finalRSS:lastRow.rss,peak:lastRow.peak,private:lastRow.private,originals:lastRow.originals,shown:lastRow.shown,posts:lastRow.writes}))
    assert(rows.every(x=>x.originals===0),'the history list must use thumbnails, not full images')
    assert(lastRow.shown>0)
 }finally{await app.close().catch(()=>{})}
}
main().catch(e=>{console.error(e);process.exitCode=1})
