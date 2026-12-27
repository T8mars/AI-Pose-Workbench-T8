// STUDIO_TEST_URL: localhost preview. No cloud traffic. Drive the compiled
// app through its real queue, IndexedDB, native folder implementation and reload.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { unzipSync } from 'fflate'
import { mkdtemp, rm, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createBatchOutputStore } from '../electron/batch-output.mjs'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,
  args:process.env.STUDIO_SOFTWARE_GPU?['--disable-gpu']:[]})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1460,height:980},serviceWorkers:'block'})
page.setDefaultTimeout(9000)
const errors:string[]=[]
const disk=await mkdtemp(join(tmpdir(),'t8-series-'))
const profile=join(disk,'profile')
let store=createBatchOutputStore(profile, (bytes: Buffer) => bytes)
let posts=0,queries=0,uploads=0,cancel=false,fail=true
let batch:any
let thumbs=0,originals=0
const used=new Set<string>()
try{
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  const b=(name:string,scope=page)=>scope.getByRole('button',{name,exact:true})
  const result='https://media.seedance.nz/test-result.png'
  const tasks:string[]=[]
  let png:Buffer
  await page.route('**/*',async(route:any)=>{
    const request=route.request(),url=new URL(request.url())
    if(url.origin!==origin){errors.push('network: '+url.hostname);return route.abort()}
    if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<html></html>'})
    if(url.pathname==='/api/proxy'){
      const target=request.headers()['x-target-url']
      if(target===result)return route.fulfill({body:png,contentType:'image/png'})
      if(target.endsWith('/v1/files/upload')){
        uploads++
        return route.fulfill({json:{url:'https://media.seedance.nz/test-reference.png'}})
      }
      if(request.method()==='POST'){
        assert.equal(new URL(target).pathname,'/v1/image/generations')
        assert.equal(request.postDataJSON().n,1)
        const id='fake-'+(++posts)
        tasks.push(id)
        return route.fulfill({json:{task_id:id}})
      }
      assert.ok(tasks.some(id=>target.endsWith('/'+id)))
      queries++
      return route.fulfill({json:{data:{status:'SUCCESS',result_url:result}}})
    }
    if(url.pathname.startsWith('/api/')||request.method()!=='GET'){errors.push(url.pathname);return route.abort()}
    if(url.pathname.startsWith('/data/'))return route.fulfill({json:[]})
    return route.continue()
  })
  await page.exposeFunction('qaDisk',async(name:string,value:any)=>{
    if(name==='choose'){
      if(cancel)return {cancelled:true}
      const folder=await store.choose(disk,value)
      batch={...value,...folder}
      return folder
    }
    if(name==='stage'){
      if(fail&&batch.items[80]?.id===value.id)return {error:'ENOSPC'}
      const data=Uint8Array.from(value.data)
      assert.equal(Buffer.compare(data,png),0)
      assert.deepEqual(Object.keys(value).sort(),['batchId','data','id','token'])
      used.add(value.id)
      return store.stage({...value,data}).catch((e:Error)=>{errors.push('stage: '+e.message);throw e})
    }
    if(name==='picture'){
      if(value.preview)thumbs++;else originals++
      const reply=await store.picture(value)
      return {...reply,data:Array.from(reply.data)}
    }
    assert.ok(['publish','cancel','audit','catalog'].includes(name))
    return store[name](value).catch((e:Error)=>{errors.push(name+': '+e.message);throw e})
  })
  await page.addInitScript(()=>{
    const win=window as any
    win.batchOutput=Object.fromEntries(['choose','stage','publish','cancel','audit','catalog','picture'].map(name=>[name,async(v:any)=>{
      const reply=await win.qaDisk(name,name==='stage'?{...v,data:Array.from(v.data)}:v)
      return name==='picture'?{...reply,data:Uint8Array.from(reply.data)}:reply
    }]))
  })
  await page.goto(origin+'/fixture')
  png=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=144
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='#48a'
    ctx.fillRect(0,0,144,144)
    const data=canvas.toDataURL()
    const portrait={id:'face-test',source:'upload',标题:'本机样图',原图:data,缩略图:data,宽:144,高:144}
    localStorage.pose_atlas_api_config_v3=JSON.stringify({providers:{seedance:{apiKey:'fixture-only',baseUrl:'https://www.zzai.app'}}})
    localStorage.pose_atlas_recipe_v3=JSON.stringify({portrait,pose:null,costume:null,extraImages:[]})
    return data.split(',')[1]
  }),'base64')
  const dlg=page.getByRole('dialog',{name:'写真导演',exact:true})
  const db=()=>page.evaluate(()=>new Promise<any>((ok,fail)=>{
    const get=indexedDB.open('pose_atlas_studio_db',1)
    get.onsuccess=()=>{
      const conn=get.result
      const job=conn.transaction('kv_store').objectStore('kv_store').get('pose_atlas_seedance_batch_v1')
      job.onsuccess=()=>{
        const history=conn.transaction('kv_store').objectStore('kv_store').get('pose_atlas_history_v3')
        history.onsuccess=()=>{
          const q=job.result
          ok({paused:q?.submissionPaused,history:history.result?.length,entries:q?.batches.map((batch:any)=>batch.items.map((i:any)=>[i.status,i.exposure?.round,i.disk,i.resultId]))})
          conn.close()
        }
      }
    }
    get.onerror=fail
  }))
  const perf=process.env.STUDIO_QA_METRICS?await page.context().newCDPSession(page):null
  if(perf){
    await perf.send('Performance.enable')
    page.on('crash',()=>console.error('renderer crash at',posts,'mock generation calls'))
  }
  let lastSample=-20
  const waitFor=async (verify:(x:any)=>boolean,reason:string) => {
    const limit=Date.now()+120000
    let nextPrint=Date.now()+6000
    while(Date.now()<limit){
      const value=await db()
      if(perf&&posts>=lastSample+15){
        lastSample=posts
        const {metrics}=await perf.send('Performance.getMetrics')
        const get=(name:string)=>metrics.find((m:{name:string})=>m.name===name)?.value
        console.log('QA sample',posts,'mock posts; JS heap MiB',Math.round(get('JSHeapUsedSize')/1048576),'nodes',get('Nodes'))
      }
      if(verify(value))return value
      const exception=value.entries?.flat().find((row:any)=>['unknown','attention','failed'].includes(row[0]))
      if(exception||value.paused&&reason==='disk-full'&&posts<101){
        throw Error(reason+' '+errors.join(';')+' stopped at '+posts+' '+JSON.stringify(exception)+' '+(await page.locator('body').innerText()).slice(-2500))
      }
      if(Date.now()>=nextPrint){
        nextPrint=Date.now()+12000
        const items=value.entries?.at(-1)
        const next=items?.findIndex((r:any)=>r[0]!=='done')
        console.log('checking',reason,{posts,queries,uploads,paused:value.paused,history:value.history,next,row:items?.[next]})
      }
      if(errors.length)throw Error(errors.join(';'))
      await page.waitForTimeout(250)
    }
    throw Error(reason+JSON.stringify(await db()).slice(0,380))
  }
  const plan=async (n:number)=>{
    await b('写真导演').click()
    await b('同组再抽',dlg).click()
    await dlg.getByLabel('计划轮数').fill(String(n))
    await b('预览计划',dlg).click()
    await dlg.locator('article').nth(n-1).waitFor()
    await dlg.getByLabel('顺序执行').check()
  }
  const send=async()=>{
    await b('提交所选',dlg).click()
    await b('确认提交',dlg).click()
  }
  await page.goto(origin+'/studio')
  await plan(20)
  await dlg.locator('summary').filter({hasText:'系列卡'}).first().click()
  await dlg.getByLabel('系列名称').fill('before-trial')
  await b('另存',dlg).click()
  await b('载入计划',dlg).first().waitFor()
  await b('选前 4 轮 · 4 张',dlg).click()
  await dlg.getByLabel('本次最多新发').fill('2')
  await send()
  await dlg.waitFor({state:'hidden'})
  await waitFor(v=>v.entries?.[0][1][0]==='done','initial cap')
  await page.waitForTimeout(250)
  assert.equal(posts,2)
  await page.reload()
  await b('按序提交剩余 2 张').waitFor()
  assert.equal(posts,2)
  await b('按序提交剩余 2 张').click()
  await waitFor(v=>v.entries[0][3][0]==='done','trial')
  assert.equal(posts,4)
  await page.reload()
  await b('写真导演').click()
  await dlg.locator('summary').filter({hasText:'系列卡'}).first().click()
  await b('载入计划',dlg).first().click()
  await b('选中剩余 16 轮',dlg).click()
  await dlg.getByLabel('每轮张数').selectOption('2')
  await dlg.getByText(/与上次不同：每轮张数/).waitFor()
  await dlg.getByLabel('每轮张数').selectOption('1')
  await send()
  await dlg.waitFor({state:'hidden'})
  const twenty=await waitFor(v=>v.entries[1]?.[15][0]==='done','continued')
  assert.equal(posts,20)
  assert.deepEqual(twenty.entries.flat().map((row:any)=>row[1]),Array.from({length:20},(_,i)=>i+1))
  console.log('PASS: pre-trial series 20→cap 2, reload no automatic send, 2 more, reload, change check, 16 more; 20 unique rounds')
  await page.reload()
  await plan(100)
  await dlg.getByLabel('本批存到文件夹').check()
  cancel=true
  await send()
  await dlg.getByText(/已取消选择文件夹/).waitFor()
  assert.equal(posts,20)
  cancel=false
  await send()
  await dlg.waitFor({state:'hidden'})
  const full=await waitFor(v=>v.paused&&v.entries[2]?.[80][0]==='done','disk-full')
  assert.equal(used.size,80)
  assert.equal(posts,101)
  assert.equal(full.entries[2][80][2],'full')
  await b('从历史补存').waitFor()
  fail=false
  await b('从历史补存').click()
  await waitFor(v=>v.entries[2][80][2]==='saved','repair')
  assert.equal(posts,101)
  assert.equal(used.size,81)
  await b('允许新提交').click()
  await b('按序提交剩余 19 张').waitFor()
  await page.waitForTimeout(400)
  assert.equal(posts,101)
  await b('按序提交剩余 19 张').click()
  const final=await waitFor(v=>v.entries[2]?.every((row:any)=>row[0]==='done'&&row[2]==='saved'),'all saved')
  assert.equal(posts,120)
  assert.equal(used.size,100)
  assert.equal(final.history,80)
  await store.dispose()
  store=createBatchOutputStore(profile, (bytes: Buffer) => bytes)
  await page.reload()
  await b('核对落盘').click()
  await page.getByText('原图校验通过 100 张。').waitFor()
  assert.equal((await readdir(await store.directory(batch))).length,100)
  const atReview={posts,queries,uploads}
  const review=page.getByRole('dialog',{name:'从本批选片',exact:true})
  const checkReview=async(n:number)=>{
    await b('从本批选片').click()
    await review.getByText(new RegExp('已完成 100 · 已核验 '+n+' · 可选 '+n+' · 缺失或未核验 '+(100-n))).waitFor()
  }
  await checkReview(100)
  assert.equal(await b('每轮选一张',review).count(),0)
  await review.getByRole('img').nth(11).waitFor()
  assert.equal(thumbs,12)
  assert.equal(originals,0)
  const first=review.getByRole('article').first()
  await first.getByRole('button',{name:/查看原图/}).click()
  await page.getByRole('dialog',{name:/第 1 轮/}).getByRole('img').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(originals,1)
  for(let i=0;i<12;i++){
    await b('通过',review.getByRole('article').nth(i)).click()
    await b('下载通过图 ('+(i+1)+')',review).waitFor()
  }
  await b('撤销标记',review).click()
  await b('下载通过图 (11)',review).waitFor()
  await b('通过',review.getByRole('article').last()).click()
  await b('下载通过图 (12)',review).waitFor()
  await b('下一页',review).click()
  await review.getByRole('article',{name:/第 13 轮/}).waitFor()
  await page.reload()
  await checkReview(100)
  await b('只看通过',review).click()
  const [download]=await Promise.all([page.waitForEvent('download'),b('下载通过图 (12)',review).click()])
  const zip=unzipSync(await readFile(await download.path()))
  assert.deepEqual(Object.keys(zip),Array.from({length:12},(_,i)=>'R'+String(i+1).padStart(3,'0')+'-01.png'))
  for(const image of Object.values(zip))assert.equal(Buffer.compare(image,png),0)
  assert.equal(originals,13)
  if(process.env.T8_PHOTO_QA)await review.screenshot({path:join(process.env.T8_PHOTO_QA,'batch-pass.png')})
  assert.equal(await b('比较标记',first).count(),0,'no history counterpart for old original')
  await b('加入项目',first).click()
  const project=page.getByRole('dialog',{name:'把成片加入项目'})
  await project.getByLabel('项目名称').fill('archived picture')
  await b('新建项目',project).click()
  await b('保存此成片',project).click()
  await project.waitFor({state:'hidden'})
  await b('加入项目',first).click()
  await b('成片已加入本机项目',project).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(originals,14)
  await page.setViewportSize({width:390,height:844})
  assert.ok(await review.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1))
  await page.setViewportSize({width:1460,height:980})
  await b('完成',review).click()
  assert.deepEqual({posts,queries,uploads},atReview)
  assert.equal((await db()).history,80)
  console.log('PASS: 100/100 available after restart independent of 80-row history. Page 1 read 12 thumbs, 0 originals; one zoom, 12 exact ZIP originals after undo, page turn and reload.')
  // Simulate a missing output older than the history buffer after restart.
  // The original task must be queried only on explicit confirmation.
  const dir=await store.directory(batch)
  assert.ok(dir.startsWith(join(disk,'T8-')))
  assert.ok((await readdir(dir)).includes('R001-01.png'))
  await rm(join(dir,'R001-01.png'))
  const archived=await page.evaluate(()=>new Promise<any>((resolve,reject)=>{
    const req=indexedDB.open('pose_atlas_studio_db',1)
    req.onerror=reject
    req.onsuccess=()=>{
      const conn=req.result, store=conn.transaction('kv_store').objectStore('kv_store')
      const index=store.get('t8_project_gallery_v1')
      index.onsuccess=()=>{
        const {assets,projects}=index.result
        const work=store.get('t8_project_asset_'+assets[0].id)
        work.onsuccess=()=>{
          const {draft,output}=work.result
          resolve([assets.length,projects[0].picks.length,!!draft,output.prompt,output.imageUrl.startsWith('data:image/png;')])
          conn.close()
        }
      }
    }
  }))
  assert.deepEqual(archived,[1,1,false,'',true])
  console.log('PASS: evicted R001 is an independent picture-only project copy, no duplicate, source removed.')
  await checkReview(99)
  await b('下载通过图 (11)',review).waitFor()
  assert.equal(await first.getByRole('button').first().isDisabled(),true)
  await b('完成',review).click()
  assert.deepEqual({posts,queries,uploads},atReview)
  await b('核对落盘').click()
  await page.getByText('原图校验通过 99 张。').waitFor()
  const recover=b('查原任务补存')
  await recover.waitFor()
  const before=queries
  page.once('dialog',(d:any)=>d.dismiss())
  await recover.click()
  assert.equal(queries,before)
  page.once('dialog',(d:any)=>d.accept())
  await recover.click()
  await page.getByText('补存完成。',{exact:true}).waitFor()
  assert.equal(queries,before+1)
  assert.equal(posts,120)
  await b('核对落盘').click()
  await page.getByText('原图校验通过 100 张。').waitFor()
  assert.equal((await readdir(dir)).length,100)
  assert.deepEqual(errors,[])
  console.log('PASS: removed a file evicted from history, denied then approved the old-task lookup. One extra GET, zero resubmissions; all 100 hashes valid.')
  console.log('PASS: picker cancelled then accepted; disk full at #81, paused, saved from history, explicit resume through #100, restarted and verified 100 files despite 80 history limit.',{posts,queries,uploads,actualExternalRequests:0})
  // Discontinuous director rounds: missing copy 5.1 must not shift 5.2 or 9.
  await page.reload()
  await plan(9)
  await dlg.getByLabel('每轮张数').selectOption('2')
  await b('全不选',dlg).click()
  for(const round of [2,5,9])await dlg.locator('article').nth(round-1).getByRole('checkbox').first().check()
  await dlg.getByLabel('本批存到文件夹').check()
  await send()
  await dlg.waitFor({state:'hidden'})
  await waitFor(v=>v.entries.at(-1).length===6&&v.entries.at(-1).every((r:string[])=>r[2]==='saved'),'multi-copy')
  assert.equal(posts,126)
  const again={posts,queries,uploads}
  const multiDir=await store.directory(batch)
  assert.ok(multiDir.startsWith(join(disk,'T8-'))&&multiDir!==dir)
  // A previously passed copy goes missing. Choosing a sibling should still
  // supersede its old pass if the exact original reappears later.
  const gone=join(multiDir,'R005-01.png')
  const saved=await readFile(gone)
  await b('从本批选片').first().click()
  await review.getByText(/已完成 6 · 已核验 6/).waitFor()
  await b('通过',review.getByRole('article',{name:'第 5 轮 · 第 1 份',exact:true})).click()
  await b('下载通过图 (1)',review).waitFor()
  await b('完成',review).click()
  await rm(gone)
  const multi=async()=>{
    await b('从本批选片').first().click()
    await review.getByText(/已完成 6 · 已核验 5 · 可选 5 · 缺失或未核验 1/).waitFor()
  }
  await multi()
  const slot=(r:number,c:number)=>review.getByRole('article',{name:'第 '+r+' 轮 · 第 '+c+' 份',exact:true})
  await b('通过',slot(2,1)).click()
  await b('下载通过图 (1)',review).waitFor()
  await b('每轮选一张',review).click()
  await b('选这张',slot(2,2)).click()
  await slot(5,1).waitFor()
  assert.equal(await review.getByRole('article').count(),2)
  assert.equal(await slot(5,1).getByRole('button').first().isDisabled(),true)
  await b('撤销标记',review).click()
  await slot(2,1).waitFor()
  assert.equal(await b('选这张',slot(2,1)).getAttribute('aria-pressed'),'true')
  await b('选这张',slot(2,2)).click()
  await slot(5,1).waitFor()
  await b('跳过本轮',review).click()
  await b('选这张',slot(9,1)).click()
  await b('下载通过图 (2)',review).waitFor()
  await b('上一轮',review).click()
  await b('选这张',slot(5,2)).click()
  await b('下载通过图 (3)',review).waitFor()
  await page.reload()
  await multi()
  const [out]=await Promise.all([page.waitForEvent('download'),b('下载通过图 (3)',review).click()])
  assert.deepEqual(Object.keys(unzipSync(await readFile(await out.path()))),['R002-02.png','R005-02.png','R009-01.png'])
  assert.deepEqual(again,{posts,queries,uploads})
  assert.deepEqual(errors,[])
  console.log('PASS: one per round for 2,5,9 x2. Missing 5.1 remains empty. Replace, undo, skip and resume on reload, exact ZIP 2.2, 5.2, 9.1. No extra submits.')
  await writeFile(gone,saved,{flag:'wx'})
  await b('重新核对',review).click()
  await review.getByText(/已完成 6 · 已核验 6/).waitFor()
  assert.equal(await b('通过',slot(5,1)).count(),1,'a reappearing copy must not regain a superseded pass')
  assert.equal(await b('已通过',slot(5,2)).count(),1)
  await b('下载通过图 (3)',review).waitFor()
  console.log('PASS: restoring original 5.1 does not undo replacement with 5.2')
  // History passes are deliberately independent of file marks: originals can
  // be evicted from history or removed from disk at different times.
  await b('完成',review).click()
  await page.goto(origin+'/history?survey='+batch.batchId)
  const survey=page.getByRole('dialog',{name:/整组选片/})
  await b('每轮选一张',survey).click()
  const photo=(r:number,c:number)=>survey.getByRole('article',{name:'第 '+r+' 轮 · 第 '+c+' 份',exact:true})
  await b('下载通过图 (0)',survey).waitFor()
  await b('选这张',photo(2,1)).click()
  await photo(5,1).waitFor()
  await b('撤销选片',survey).click()
  await b('选这张',photo(2,2)).click()
  await b('选这张',photo(5,1)).click()
  await photo(9,1).waitFor()
  if(process.env.T8_PHOTO_QA)await survey.screenshot({path:join(process.env.T8_PHOTO_QA,'rounds.png')})
  await b('普通选片',survey).click()
  await b('下载通过图 (2)',survey).waitFor()
  await page.reload()
  const [historyZip]=await Promise.all([page.waitForEvent('download'),b('下载通过图 (2)',survey).click()])
  assert.deepEqual(Object.keys(unzipSync(await readFile(await historyZip.path()))),['R002-02.png','R005-01.png'])
  assert.deepEqual(errors,[])
  assert.deepEqual(again,{posts,queries,uploads})
  console.log('PASS: independent history picks, advance/undo/normal mode/refresh with exact ZIP 2.2 and 5.1.')
  await page.goto(origin+'/studio')
  await b('从本批选片').first().click()
  await b('比较标记',slot(5,2)).click()
  const matched=page.getByRole('dialog',{name:/比较标记/})
  await b('采用目录选择',matched).click()
  await matched.waitFor({state:'hidden'})
  await b('比较标记',slot(5,1)).click()
  await b('采用历史选择',matched).click()
  await matched.waitFor({state:'hidden'})
  await b('下载通过图 (4)',review).waitFor()
  await b('完成',review).click()
  await page.goto(origin+'/history?survey='+batch.batchId)
  await b('下载通过图 (3)',survey).waitFor()
  assert.deepEqual(again,{posts,queries,uploads})
  console.log('PASS: same SHA; explicit single picks 5.2 disk to history and 5.1 history to disk. 0 new tasks.')
  await page.goto(origin+'/studio')
  await plan(20)
  await dlg.getByLabel('每轮张数').selectOption('2')
  await dlg.locator('summary').filter({hasText:'系列卡'}).first().click()
  await dlg.getByLabel('系列名称').fill('all-twenty')
  await b('另存',dlg).click()
  await dlg.getByText(/all-twenty/).first().waitFor()
  await b('选前 4 轮 · 8 张',dlg).click()
  await dlg.getByLabel('本批存到文件夹').check()
  await send()
  await dlg.waitFor({state:'hidden'})
  await waitFor(v=>v.entries.at(-1).length===8&&v.entries.at(-1).every((r:string[])=>r[2]==='saved'),'series part A')
  const firstDir=await store.directory(batch)
  await page.reload()
  async function shelf(){
    await b('写真导演').click()
    await dlg.locator('summary').filter({hasText:'系列卡'}).first().click()
    return dlg.locator('div.border-t').filter({has:page.locator('b').filter({hasText:/all-twenty/})}).last()
  }
  await b('载入计划',await shelf()).click()
  await b('选中剩余 16 轮',dlg).click()
  await dlg.getByLabel('本批存到文件夹').check()
  await send()
  await dlg.waitFor({state:'hidden'})
  await waitFor(v=>v.entries.at(-1).length===32&&v.entries.at(-1).every((r:string[])=>r[2]==='saved'),'series part B')
  assert.equal(posts,166)
  const done={posts,queries,uploads}
  const lastDir=await store.directory(batch)
  assert.notEqual(firstDir,lastDir)
  await rm(join(firstDir,'R003-01.png'))
  await rm(join(lastDir,'R020-02.png'))
  await page.reload()
  await b('整套选片',await shelf()).click()
  const whole=page.getByRole('dialog',{name:/整套选片/})
  await whole.getByText(/已出图 40 · 记录落盘 40 · 可从历史交付 40/).waitFor()
  await b('核对本机目录',whole).click()
  await whole.getByText('文件核验通过 38').waitFor()
  await whole.getByText(/查看差额与异常/).click()
  await whole.getByText('R003-01 · 目录文件缺失').waitFor()
  await whole.getByText('R020-02 · 目录文件缺失').waitFor()
  if(process.env.T8_PHOTO_QA)await whole.screenshot({path:join(process.env.T8_PHOTO_QA,'complete-20.png')})
  await b('比较标记 · R001-01',whole).click()
  await matched.getByText('标记相同，无需更改。').waitFor()
  await page.keyboard.press('Escape')
  await matched.waitFor({state:'hidden'})
  await b('每轮选一张',whole).click()
  const picks=[]
  for(let r=1;r<=20;r++){
    const copy=r%2+1
    const card=whole.getByRole('article',{name:'第 '+r+' 轮 · 第 '+copy+' 份',exact:true})
    await b('选这张',card).click()
    picks.push('R'+String(r).padStart(3,'0')+'-0'+copy+'.png')
  }
  // Use the actual last-round pick from the second batch, not a same-number neighbor.
  await b('比较标记 · R020-01',whole).click()
  await b('采用历史选择',matched).click()
  await matched.waitFor({state:'hidden'})
  await b('比较标记 · R020-01',whole).click()
  await matched.getByText('标记相同，无需更改。').waitFor()
  await page.keyboard.press('Escape')
  await matched.waitFor({state:'hidden'})
  const [delivery]=await Promise.all([page.waitForEvent('download'),b('下载通过图 (20)',whole).click()])
  assert.deepEqual(Object.keys(unzipSync(await readFile(await delivery.path()))),picks)
  await b('转到原批次：R020-02 · 目录文件缺失',whole).click()
  await whole.waitFor({state:'hidden'})
  await dlg.waitFor({state:'hidden'})
  await page.locator('#studio-batch-results li.ring-2').waitFor()
  assert.equal(await page.locator('#studio-batch-results li.ring-2').getAttribute('id'),'studio-task-'+batch.items.at(-1).id)
  assert.deepEqual(done,{posts,queries,uploads})
  assert.deepEqual(errors,[])
  console.log('PASS: 4+16 x2 in 2 real directories; receipt 40, checked 38, missing 3.1+20.2, history 40, selected exact 20 alternating copies, no retry.')
}catch(e){
  console.error({posts,queries,uploads,errors},(await page.locator('body').innerText({timeout:1200}).catch(()=>'' )).slice(-1300))
  throw e
}finally{
  await browser.close()
  await store.dispose()
  await rm(disk,{force:true,recursive:true})
}
