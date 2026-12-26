// STUDIO_TEST_URL: localhost preview. No cloud traffic. Drive the compiled
// app through its real queue, IndexedDB, native folder implementation and reload.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createBatchOutputStore } from '../electron/batch-output.mjs'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1460,height:980},serviceWorkers:'block'})
page.setDefaultTimeout(9000)
const errors:string[]=[]
const disk=await mkdtemp(join(tmpdir(),'t8-series-'))
const profile=join(disk,'profile')
let store=createBatchOutputStore(profile)
let posts=0,queries=0,uploads=0,cancel=false,fail=true
let batch:any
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
    assert.ok(['publish','cancel','audit'].includes(name))
    return store[name](value).catch((e:Error)=>{errors.push(name+': '+e.message);throw e})
  })
  await page.addInitScript(()=>{
    const win=window as any
    win.batchOutput=Object.fromEntries(['choose','stage','publish','cancel','audit'].map(name=>[name,(v:any)=>
      win.qaDisk(name,name==='stage'?{...v,data:Array.from(v.data)}:v)]))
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
  const waitFor=async (verify:(x:any)=>boolean,reason:string) => {
    const limit=Date.now()+120000
    let nextPrint=Date.now()+6000
    while(Date.now()<limit){
      const value=await db()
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
  await b('先试 4 轮',dlg).click()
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
  store=createBatchOutputStore(profile)
  await page.reload()
  await b('核对落盘').click()
  await page.getByText('原图校验通过 100 张。').waitFor()
  assert.equal((await readdir(await store.directory(batch))).length,100)
  // Simulate a missing output older than the history buffer after restart.
  // The original task must be queried only on explicit confirmation.
  const dir=await store.directory(batch)
  assert.ok(dir.startsWith(join(disk,'T8-')))
  assert.ok((await readdir(dir)).includes('R001-01.png'))
  await rm(join(dir,'R001-01.png'))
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
}catch(e){
  console.error({posts,queries,uploads,errors},(await page.locator('body').innerText()).slice(-1300))
  throw e
}finally{
  await browser.close()
  await store.dispose()
  await rm(disk,{force:true,recursive:true})
}
