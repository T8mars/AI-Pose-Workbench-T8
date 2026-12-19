// Integration acceptance for the roadmap. All data is synthetic; provider traffic is intercepted.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const origin = 'http://127.0.0.1:4206'
const STORE = { history: 'pose_atlas_history_v3', recipe: 'pose_atlas_recipe_v3',
  prompt: 'pose_atlas_draft_prompt_v1', options: 'pose_atlas_draft_options_v1', undo: 'pose_atlas_draft_undo_v1',
  queue: 'pose_atlas_seedance_batch_v1', pub: 'pose_atlas_gallery_publications_v1' }
const cfg = 'pose_atlas_api_config_v3'
const safe = 'pose_atlas_safe_mode_v1'

async function until(fn, message, ms = 14000) {
  const end = Date.now() + ms
  do {
    const result = await fn()
    if (result) return result
    await delay(100)
  } while (Date.now() < end)
  throw new Error(message)
}

async function db(page, { set, get }) {
  return page.evaluate(async ({ set, get }) => {
    const disk = await new Promise((resolve, reject) => {
      const request = indexedDB.open('pose_atlas_studio_db', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('kv_store')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise((resolve, reject) => {
        const tx = disk.transaction('kv_store', set ? 'readwrite' : 'readonly')
        const store = tx.objectStore('kv_store')
        for (const [k, v] of Object.entries(set || {})) store.put(v, k)
        const request = get ? store.get(get) : null
        tx.oncomplete = () => resolve(request?.result)
        tx.onabort = tx.onerror = () => reject(tx.error)
      })
    } finally { disk.close() }
  }, { set, get })
}

async function fixture(context, onProvider) {
  const blocked = []
  await context.route(url => url.origin !== origin, route => { blocked.push(route.request().url()); return route.abort() })
  await context.route(origin + '/audit-fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }))
  await context.route(origin + '/api/**', async route => {
    if (onProvider) return onProvider(route)
    blocked.push(route.request().url())
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  await page.goto(origin + '/audit-fixture')
  const raster = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 24
    const c = canvas.getContext('2d')
    c.fillStyle = '#459a72'
    c.fillRect(0, 0, 32, 24)
    return canvas.toDataURL('image/png')
  })
  return { page, blocked, raster }
}

function recipeFields({ portrait, costume, pose, extraImages }) {
  return { portrait, costume, pose, extraImages }
}

async function fullDraft(browser) {
  const ctx = await browser.newContext({ locale: 'zh-CN' })
  try {
    const { page, blocked, raster } = await fixture(ctx)
    const settings = { activeProvider: 'gpt', useProxy: false, imagePassMode: 'base64', stylePreset: 'realistic',
      comfyuiParams: { configVersion: 3 }, providers: {
        seedance: { apiKey: 'audit-seedance-only' }, gpt: { apiKey: 'audit-gpt-only', baseUrl: 'https://audit-endpoint.invalid/v1' },
        'runninghub-cn': { apiKey: 'audit-rh-only' },
      } }
    await page.evaluate(({ cfg, safe, settings }) => {
      localStorage.setItem(cfg, JSON.stringify(settings)); localStorage.setItem(safe, 'true')
    }, { cfg, safe, settings })
    const renderedPose = '/assets/system-poses/img/depth/t8_step_turn_P080_front.webp'
    const expectedRecipe = {
      portrait: { id:'audit-portrait', 发型名称:'验收人像', 标题:'验收人像', 原图:raster, 缩略图:raster },
      costume: { id:'audit-costume', 分类:'外套', 服装名称:'验收服装', 原图:'/assets/audit-costume-side.png', 缩略图:raster,
        预览图:'/assets/audit-costume-side.png', selectedView:'side', views:[
          {id:'front', label:'正面', 原图:raster, 缩略图:raster, 预览图:raster},
          {id:'side', label:'侧面', 原图:'/assets/audit-costume-side.png', 缩略图:raster, 预览图:'/assets/audit-costume-side.png'}] },
      pose: { id:'t8_step_turn_P080_front', 体系:'基础', 姿势编号:'P080', 分类:'站姿', 姿势名称:'踏台回望', 角度:'正面',
        原图:'/assets/system-poses/img/t8_step_turn_P080_front.png', 缩略图:'/assets/system-poses/thumbs/t8_step_turn_P080_front.jpg', useDepth:true },
      extraImages:[{ id:'audit-extra-1', name:'附图甲', url:raster }, { id:'audit-extra-2', name:'附图乙', url:raster }],
    }
    const body = Buffer.from(raster.split(',')[1], 'base64')
    const heads = []
    await ctx.route(origin + '/assets/audit-costume-side.png', route => {
      if (route.request().method() === 'HEAD') heads.push('/assets/audit-costume-side.png')
      return route.fulfill({ contentType:'image/png',body })
    })
    await ctx.route(origin + renderedPose, route => {
      if (route.request().method() === 'HEAD') heads.push(renderedPose)
      return route.continue()
    })
    const savedModel = 'qwen-image-3.0-global-i2i'
    const modelParams = { resolution:'2k', ratio:'4:3', negativePrompt:'不要边框', seed:174, promptExtend:true }
    const snap = {
      recipe: expectedRecipe, prompt:'', settings: { activeProvider:'seedance', useProxy:true, stylePreset:'realistic', sendStitchedSheet:true,
        seedanceParams:{ [savedModel]:modelParams } },
      models: { seedance:{model:savedModel,customModel:''} },
    }
    const old = { portrait:null, costume:null, pose:null, extraImages:[{ id:'before', name:'原有草稿附图', url:raster }] }
    const row = { id:'recipe-audit', createdAt:1, provider:'seedance', model:savedModel, imageUrl:raster, prompt:'', recipeSummary:'完整恢复样张', snapshot:snap }
    const missing = { ...row, id:'bad-image', recipeSummary:'缺失素材样张', snapshot: { ...snap, recipe: { ...expectedRecipe,
      extraImages:[{ id:'missing', name:'缺失', url:'/img/audit-nonexistent.png' }] } } }
    const stale = { ...row, id:'old-model', recipeSummary:'失效模型样张', snapshot: { ...snap, models:{seedance:{model:'obsolete-fixture',customModel:''}} } }
    await ctx.route(origin+'/img/audit-nonexistent.png',route=>route.fulfill({status:404,body:'fixture absent'}))
    const pending = { paused:true,batches:[{ id:'untouched-queue', createdAt:1, snapshot:snap, summary:'unchanged', items:[{id:'untouched-item',status:'unknown'}] }] }
    await db(page,{set:{ [STORE.history]:[row,missing,stale], [STORE.recipe]:old, [STORE.prompt]:'工作区保留文字', [STORE.queue]:pending }})
    await page.goto(origin+'/history')
    const detail=page.getByRole('dialog',{name:'生成记录详情',exact:true})
    const clicks=[]
    async function click(locator, label) { await locator.click(); clicks.push(label) }
    async function open(name, track=false) {
      const card=page.getByRole('button',{name:'查看生成记录：'+name,exact:true})
      const start=detail.getByRole('button',{name:'恢复整套草稿',exact:true})
      if (track) { await click(card,'open history row'); await click(start,'preview full restore') }
      else { await card.click(); await start.click() }
    }
    async function confirm(track=false) {
      const button=detail.getByRole('button',{name:'确认恢复整套草稿',exact:true})
      if(track) await click(button,'confirm restore'); else await button.click()
    }
    const originalSettings = await page.evaluate(key=>localStorage.getItem(key),cfg)
    const protectedKeys = options => ({
      useProxy:options.useProxy, imagePassMode:options.imagePassMode, activeGpt:options.providers.gpt.baseUrl,
      all:Object.fromEntries(Object.entries(options.providers).map(([key,value])=>[key,[value.apiKey,value.baseUrl]])),
    })
    for (const [name, error] of [['失效模型样张',/历史模型已不可用/],['缺失素材样张',/找不到历史配方的参考图/]]) {
      await open(name); await confirm(); await detail.getByRole('alert').filter({hasText:error}).waitFor()
      assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),old)
      assert.equal(await db(page,{get:STORE.prompt}),'工作区保留文字')
      await detail.getByRole('button',{name:'Close',exact:true}).click()
    }
    await open('完整恢复样张')
    await page.evaluate(key => {
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function (...args) {
        if(args[1]===key) {
          IDBObjectStore.prototype.put=put
          throw new DOMException('Synthetic storage quota failure','QuotaExceededError')
        }
        return put.apply(this,args)
      }
    },STORE.prompt)
    await confirm()
    await detail.getByRole('alert').filter({hasText:/Synthetic storage quota failure/}).waitFor()
    assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),old)
    assert.equal(await db(page,{get:STORE.prompt}),'工作区保留文字')
    assert.equal(await db(page,{get:STORE.undo}),undefined)
    await detail.getByRole('button',{name:'Close',exact:true}).click()

    await open('完整恢复样张', true)
    await detail.getByText('空提示词',{exact:true}).waitFor()
    assert.equal((await detail.getByText(/附图甲/).count())>=2,true)
    assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),old)
    await confirm(true)
    await page.waitForURL('**/studio')
    await page.getByRole('button',{name:'撤销配方恢复',exact:true}).waitFor()
    assert.equal(await page.locator('main textarea').last().inputValue(),'')
    assert.equal(await page.getByRole('combobox',{name:'已选服装视角'}).innerText(),'侧面')
    assert.equal(await page.getByRole('button',{name:'深度',exact:true}).getAttribute('aria-pressed'),'true')
    assert.equal(await page.getByText('附图乙',{exact:true}).count()+await page.locator('input[value=附图乙]').count()>=1,true)
    assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),expectedRecipe)
    const options=await db(page,{get:STORE.options})
    assert.deepEqual(options.seedance[savedModel],modelParams)
    assert.equal(options.sendStitchedSheet,true)
    assert.deepEqual(protectedKeys(JSON.parse(await page.evaluate(key=>localStorage.getItem(key),cfg))),protectedKeys(JSON.parse(originalSettings)))
    assert.ok(heads.includes(renderedPose)&&heads.includes('/assets/audit-costume-side.png'))
    await page.reload()
    await page.getByRole('button',{name:'撤销配方恢复',exact:true}).waitFor()
    assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),expectedRecipe)
    assert.equal(await db(page,{get:STORE.prompt}),'')
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),safe),'true')
    assert.equal((await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),cfg)).useProxy,false)
    page.once('dialog',dialog=>dialog.accept())
    await page.getByRole('button',{name:'撤销配方恢复',exact:true}).click()
    await page.getByText('已撤销配方恢复',{exact:true}).waitFor()
    assert.deepEqual(recipeFields(await db(page,{get:STORE.recipe})),old)
    assert.equal(await db(page,{get:STORE.prompt}),'工作区保留文字')
    assert.equal(await db(page,{get:STORE.undo}),null)
    assert.deepEqual(await db(page,{get:STORE.queue}),pending)
    assert.equal(blocked.filter(url=>url.startsWith(origin+'/api/')).length,0)
    console.log('Restore audit: 3 recorded UI actions ('+clicks.join(' → ')+'); 3 slots, selected side, depth asset, 2 extras, empty prompt, Qwen params, original proxy/keys/Safe Mode/queue. Reload then undo works.')
    console.log('Restore negative cases: stale model, missing file and simulated aborted IndexedDB transaction preserve original three records; provider/gallery API requests = 0.')
  } finally { await ctx.close() }
}

async function queueAndRetention(browser) {
  const ctx = await browser.newContext({ locale:'zh-CN' })
  const run = '/task/openapi/ai-app/run'
  const original = '2345678901234567890'
  const approvedMedia = 'https://rh-images.xiaoyaoyou.com/fixtures/output/recovered.png'
  const queries=[]; const attempts=[]; let submit=0, upload=0, complete=false
  let png
  try {
    const { page, blocked, raster } = await fixture(ctx, async route => {
      const req=route.request()
      const target = new URL(req.headers()['x-target-url'])
      if (target.href===approvedMedia) return route.fulfill({contentType:'image/png',body:png})
      assert.equal(target.hostname,'www.runninghub.cn')
      assert.equal(req.headers().authorization,'Bearer audit-cn-only')
      if(target.pathname==='/api/webapp/apiCallDemo') {
        return route.fulfill({json:{code:0,data:{nodeInfoList:[
          {nodeId:1,fieldType:'STRING',fieldName:'prompt'}, {nodeId:2,fieldType:'IMAGE',fieldName:'image'},
        ]}}})
      }
      if(target.pathname==='/openapi/v2/media/upload/binary'){
        upload++;return route.fulfill({json:{code:0,data:{fileName:'fixture/local-audit.png'}}})
      }
      if(target.pathname===run) {
        submit++; attempts.push({ accepted:original, prompt:req.postDataJSON().nodeInfoList[0].fieldValue })
        return route.abort('connectionreset') // Mock acceptance recorded above, lost response to browser.
      }
      assert.equal(target.pathname,'/openapi/v2/query')
      assert.deepEqual(req.postDataJSON(),{taskId:original})
      queries.push(req.frame().page())
      return route.fulfill({json:complete?{status:'SUCCESS',results:[{url:approvedMedia,outputType:'png'}]}:{status:'RUNNING'}})
    })
    png=Buffer.from(raster.split(',')[1],'base64')
    await page.evaluate(key=>{
      localStorage.setItem(key,JSON.stringify({activeProvider:'runninghub-cn',providers:{
        'runninghub-cn':{apiKey:'audit-cn-only'},'runninghub-global':{apiKey:'audit-global-only'},
      }}))
    },cfg)
    const before=Array.from({length:80},(_,i)=>({ id:'kept-fixture-'+(80-i), provider:'runninghub-cn', model:'Qwen Image 2.1 编辑',
      prompt:'local audit', createdAt:80-i, imageUrl:raster, recipeSummary:'历史样张 '+(80-i) }))
    const pub={'kept-fixture-1':{historyId:'kept-fixture-1',title:'审核样张',status:'published',createdAt:9,id:9940,slug:'fixture-published-9940'}}
    await db(page,{set:{[STORE.history]:before,[STORE.pub]:pub,[STORE.recipe]:{portrait:null,costume:null,pose:null,extraImages:[{id:'test',name:'本机参考',url:raster}]}}})
    await page.goto(origin+'/history')
    const tile=page.getByRole('listitem').filter({has:page.getByRole('button',{name:'查看生成记录：历史样张 1',exact:true})})
    await tile.getByRole('button',{name:'保留成片',exact:true}).click()
    await tile.getByRole('button',{name:'已保留成片',exact:true}).waitFor()
    assert.equal((await db(page,{get:STORE.history})).length,80)
    await page.goto(origin+'/studio')
    await page.locator('main textarea').last().fill('模拟服务端已接受但 HTTP 回执丢失')
    await page.getByRole('button',{name:'生成角色图',exact:true}).click()
    await page.getByRole('textbox',{name:'已确认的任务编号'}).waitFor()
    assert.deepEqual([submit,upload,queries.length],[1,1,0])
    assert.equal(attempts[0].accepted,original)

    const twin=await ctx.newPage()
    twin.setDefaultTimeout(12000)
    await twin.goto(origin+'/studio')
    await twin.getByRole('combobox').filter({hasText:'RunningHub 国内'}).click()
    await twin.getByRole('option',{name:'RunningHub 海外',exact:true}).click()
    await twin.goto(origin+'/history')
    async function drawer(browserPage, status) {
      await browserPage.getByRole('button',{name:'待处理任务',exact:true}).click()
      const modal=browserPage.getByRole('dialog',{name:'待处理任务',exact:true})
      await modal.getByText(status,{exact:true}).waitFor()
      assert.equal(await modal.getByRole('listitem').count(),1)
      assert.equal(await modal.getByText('RunningHub 国内',{exact:true}).count(),1)
      assert.equal(await modal.getByText('Qwen Image 2.1 编辑',{exact:true}).count(),1)
      return modal
    }
    const second=await drawer(twin,'回执未知：先核对渠道，不要重发')
    await page.reload()
    const first=await drawer(page,'回执未知：先核对渠道，不要重发')
    assert.equal(submit,1)
    await first.getByRole('link',{name:/核对原任务编号/}).click()
    await second.getByRole('link',{name:/核对原任务编号/}).click()
    assert.equal(await page.getByRole('button',{name:'重试',exact:true}).count(),0)
    await twin.getByRole('textbox',{name:'已确认的任务编号'}).fill(original)
    await twin.getByRole('button',{name:'按编号恢复（只查询）'}).click()
    await until(()=>queries.length>0,'recovered ID was never queried')
    assert.equal(submit,1)
    const owner=queries[0]
    const survivor=owner===page?twin:page
    const modal=await drawer(survivor,'已接单，正在查询')
    await modal.getByText(original,{exact:true}).waitFor()
    assert.equal(await modal.getByRole('button',{name:'复制任务编号',exact:true}).count(),1)
    await survivor.evaluate(() => { navigator.clipboard.writeText = async s => { window.__copiedReceipt = s } })
    await modal.getByRole('button',{name:'复制任务编号',exact:true}).click()
    assert.equal(await survivor.evaluate(()=>window.__copiedReceipt),original)
    await owner.close()
    await survivor.addInitScript(key => {
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function (...args) {
        if(args[1]===key && !sessionStorage.getItem('audit-storage-failure-used')) {
          sessionStorage.setItem('audit-storage-failure-used','true')
          throw new DOMException('Synthetic history storage limit','QuotaExceededError')
        }
        return put.apply(this,args)
      }
    },STORE.history)
    complete=true
    await survivor.reload()
    await survivor.getByText('图片未能保存到历史。请检查本机存储空间，再按原编号恢复。',{exact:true}).waitFor()
    const onFailure=await db(survivor,{get:STORE.history})
    assert.equal(onFailure.length,80)
    assert.ok(onFailure.some(item=>item.id==='kept-fixture-2'))
    assert.ok(onFailure.find(item=>item.id==='kept-fixture-1')?.retained)
    const unsettled=(await db(survivor,{get:STORE.queue})).batches.flatMap(batch=>batch.items).find(item=>item.task?.taskId===original)
    assert.deepEqual([unsettled.status,unsettled.failure],['attention','save'])
    assert.equal(submit,1)
    await survivor.getByRole('button',{name:'查询原任务',exact:true}).click()
    await until(async ()=>(await db(survivor,{get:STORE.history})).some(x=>x.prompt===attempts[0].prompt),'original query result did not settle')
    assert.ok(queries.includes(survivor))
    assert.equal(submit,1)
    const history=await db(survivor,{get:STORE.history})
    assert.equal(history.length,80)
    assert.ok(history.find(x=>x.id==='kept-fixture-1')?.retained)
    assert.ok(!history.some(x=>x.id==='kept-fixture-2'))
    assert.equal(history.filter(x=>x.prompt===attempts[0].prompt).length,1)
    assert.deepEqual(await db(survivor,{get:STORE.pub}),pub)
    await survivor.goto(origin+'/history')
    await survivor.getByRole('button',{name:'只看已保留',exact:true}).click()
    const retained=survivor.getByRole('button',{name:'查看生成记录：历史样张 1',exact:true})
    await retained.getByRole('img').evaluate(async img=>{await img.decode(); if(img.naturalWidth!==32) throw Error('unexpected retained raster')})
    const saved=await db(survivor,{get:STORE.queue})
    assert.equal(saved.batches.flatMap(b=>b.items).filter(item=>item.task?.taskId===original).length,1)
    assert.equal(saved.batches.flatMap(b=>b.items).find(item=>item.task?.taskId===original)?.status,'done')
    assert.equal(blocked.filter(url=>url.startsWith(origin+'/api/')).length,0)
    console.log('Receipt audit: two windows + regional change + reload, 1 pending row per window; copy the original ID; submitted once, queried across owner change, single stored result, no replay.')
    console.log('Retention audit: insert #81 via real result path; history stays at 80, preserved oldest decodes at 32×24, oldest unretained evicted, published receipt byte-for-byte equivalent. Simulated full storage preserved all 80 items and the same task ID until retry. Local intercepted API only.')
  } finally { await ctx.close() }
}

async function main() {
  const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4206','--strictPort'],{windowsHide:true})
  let log='', browser
  server.stdout.on('data',b=>log+=b)
  server.stderr.on('data',b=>log+=b)
  try {
    await until(()=>log.includes('127.0.0.1:4206'),'Preview failed: '+log)
    browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
    await fullDraft(browser)
    await queueAndRetention(browser)
  } finally { if(browser)await browser.close(); server.kill() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
