// Run after npm run build. Intercept every request; no API, key, external site
// or local workbench service is used. Receipts are inspected in a clean profile.
const { chromium }=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const root=path.resolve(process.env.QA_DIST||'dist')
const base='http://127.0.0.1:4197'
const key='pose_atlas_seedance_batch_v1'
const fixture=require('./studio-local-fixture.cjs')
const get=async(page,key)=>page.evaluate(key=>new Promise((ok,fail)=>{
  const q=indexedDB.open('pose_atlas_studio_db',1)
  q.onsuccess=()=>{const r=q.result.transaction('kv_store').objectStore('kv_store').get(key)
    r.onsuccess=()=>{ok(r.result);q.result.close()}
    r.onerror=fail}
  q.onerror=fail
}),key)
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1480,height:984},serviceWorkers:'block'})
  page.setDefaultTimeout(9000)
  const writes=[],errors=[]
  page.on('pageerror',err=>errors.push(err.stack || err.message))
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),p=decodeURIComponent(url.pathname)
    if(req.method()!=='GET')writes.push(req.method())
    if(req.method()!=='GET'||url.origin!==base||p.startsWith('/api/'))return route.abort()
    if(url.protocol==='blob:')return route.continue()
    if(p==='/data/portrait-zh.json')return route.fulfill({json:Array.from({length:52},(_,i)=>({发型名称:'轻卷'+i,发长:'长发'}))})
    if(p==='/fixture')return route.fulfill({contentType:'text/html',body:'<title>Local test</title>'})
    const file=path.resolve(root,'.'+(p.includes('.')?p:'/index.html'))
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'not found'})
    return route.fulfill({path:file,contentType:({'.js':'text/javascript','.css':'text/css','.json':'application/json','.html':'text/html;charset=utf-8','.webp':'image/webp','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream'})
  })
  await page.addInitScript(()=>{
    window.noSend=true
    const listeners=new Set()
    window.emitPressure=pressure=>listeners.forEach(f=>f({at:Date.now(),rendererMiB:3600,pressure,availableMiB:700,totalMiB:16384}))
    window.workbenchHealth={
      status:async()=>null,takeFresh:async()=>false,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f)},
      clearHttp:async()=>{window.cleared=true},httpBytes:async()=>window.cleared?0:890122
    }
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const panel=page.locator('#hair-design-panel')
  const editor=page.getByRole('textbox',{name:'提示词编辑器'})
  const combo=name=>panel.getByRole('combobox',{name,exact:true})
  const open=()=>page.getByRole('button',{name:/^发型设置/}).click()
  try{
    await page.goto(base+'/fixture');await page.evaluate(fixture)
    await page.goto(base+'/studio')
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="提示词编辑器"]')?.value.includes('人物'))
    const original=await editor.inputValue()
    await open()
    await panel.getByRole('searchbox',{name:'搜索人像库发型'}).fill('轻卷31')
    await button('轻卷31').click()
    assert((await editor.inputValue()).includes('轻卷31'))
    await combo('发型款式').selectOption('低马尾')
    await combo('发长').selectOption('长发')
    await combo('刘海').selectOption('空气刘海')
    await combo('发色').selectOption('茶棕')
    const text=await editor.inputValue()
    for(const s of ['低马尾','空气刘海','茶棕','五官','姿势','服装'])assert(text.includes(s),s)
    const before=text=>text.split('\n').filter(s=>/• (服装|姿势)：/.test(s))
    assert.deepEqual(before(text),before(original))
    assert(!text.includes('和发色一致。'))
    await page.waitForTimeout(300)
    await page.reload()
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="提示词编辑器"]')?.value.includes('低马尾'))
    assert.equal(await editor.inputValue(),text)
    await open()
    assert.equal(await combo('发色').inputValue(),'茶棕')
    await button('跟随原图').click()
    assert.equal(await editor.inputValue(),original)
    console.log('1. Hair, fringe, length, color, prompt, restore and follow-original OK')
    await editor.fill('保留文字：窗边自然光。')
    await combo('发型款式').selectOption('custom')
    await panel.getByRole('textbox',{name:'自定义发型'}).fill('侧分低编发')
    await panel.getByRole('button',{name:'应用',exact:true}).click()
    await page.getByText('预览实际提示词（已应用发型）',{exact:true}).click()
    assert.equal(await editor.inputValue(),'保留文字：窗边自然光。')
    await page.locator('details:has(summary:text("预览实际提示词")) p').filter({hasText:'侧分低编发'}).waitFor()
    await button('随机发型').click()
    assert.notEqual(await combo('发型款式').inputValue(),'侧分低编发')
    await button('发型试戴').click()
    assert.equal(await panel.locator('button[aria-pressed="true"]').count(),4)
    if(process.env.QA_SCREEN_DIR)await panel.screenshot({path:path.join(process.env.QA_SCREEN_DIR,'hairstyle.png')})
    await button('清空选择').click()
    assert(await button('开始试戴').isDisabled())
    for(const s of ['低马尾','高马尾','法式大波浪'])await panel.getByRole('button',{name:s,exact:true}).click()
    await button('保存本组为待提交').click()
    await panel.getByText('已存为待提交，未调用生成接口。',{exact:true}).waitFor()
    const queued=await get(page,key)
    const batch=queued.batches.at(-1)
    assert(batch.serial&&batch.director)
    assert.deepEqual(batch.items.map(i=>i.variant.snapshot.settings.hair.style),['低马尾','高马尾','法式大波浪'])
    for(const i of batch.items){
      assert.equal(i.status,'queued');assert(!i.confirmation);assert(!i.task)
      const s=i.variant.snapshot
      assert(s.prompt.includes('保留文字：窗边自然光。')&&s.prompt.includes('发型为'+s.settings.hair.style))
      assert.equal(s.prompt.split('• 发型设计：').length,2)
      assert.deepEqual([s.recipe.portrait.id,s.recipe.pose.id,s.recipe.costume.id],['face','pose','cloth'])
    }
    console.log('2. Custom + random style OK. 3 different shot settings retained in single-file queue, none authorized')
    await page.evaluate(()=>window.emitPressure('warning'))
    await page.getByText('已减少预览加载，请保存当前工作。',{exact:true}).waitFor()
    await page.evaluate(()=>window.emitPressure('critical'))
    await page.getByText('已暂停新提交，已有任务仍可查询。',{exact:true}).waitFor()
    await page.goto(base+'/performance')
    await page.locator('#perf-budget').selectOption('32')
    await page.locator('#perf-low').click()
    await page.getByText('当前预算 16.0 MiB').waitFor()
    await button('清理临时缓存').click()
    await page.waitForFunction(()=>window.cleared===true)
    if(process.env.QA_SCREEN_DIR)await page.screenshot({path:path.join(process.env.QA_SCREEN_DIR,'performance.png')})
    assert.equal(await get(page,'pose_atlas_draft_prompt_v1'),'保留文字：窗边自然光。')
    assert.deepEqual((await get(page,key)).batches.at(-1),batch)
    await page.goto(base+'/studio')
    await page.waitForFunction(()=>document.querySelector('textarea[aria-label="提示词编辑器"]')?.value.startsWith('保留文字'))
    assert.deepEqual((await get(page,key)).batches.at(-1),batch)
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('t8_runtime_prefs_v1')).low),true)
    console.log('3. Warning + critical banners, 32→16 MiB, clear idle cache, reload, prompt and held queue OK')
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[])
    console.log('OK: POST = 0, page errors = 0')
  }catch(error){
    console.error('UI errors:',errors.slice(0,2),'requests:',writes)
    console.error((await panel.textContent({timeout:1000}).catch(()=>null))?.slice(-270))
    throw error
  }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
