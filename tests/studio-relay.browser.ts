import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { localIdentity } from '../src/lib/localIdentity'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:970},serviceWorkers:'block'})
page.setDefaultTimeout(7000)
const errors:string[]=[]
try{
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  await page.route('**/*',(r:any)=>{
    const req=r.request(),url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'||url.pathname.startsWith('/api/')){
      errors.push(req.method()+' '+url.pathname);return r.abort()
    }
    if(url.pathname==='/fixture')return r.fulfill({body:'<html></html>',contentType:'text/html'})
    return r.continue()
  })
  await page.addInitScript({content:'globalThis.__name=(fn)=>fn'})
  await page.goto(origin+'/fixture')
  const source=localIdentity('original:1'), target=localIdentity('next:2')
  const inspect=(operation:string)=>page.evaluate(async({source,target,operation}:any)=>{
    const history='pose_atlas_history_v3',review='t8_photo_survey_v1',recipe='pose_atlas_recipe_v3'
    const db=await new Promise<IDBDatabase>((ok,no)=>{
      const req=indexedDB.open('pose_atlas_studio_db',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('kv_store')
      req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)
    })
    const paint=(color:string,w=320)=>{
      const c=document.createElement('canvas'),g=c.getContext('2d')!
      c.width=w;c.height=420
      g.fillStyle='#dee7ed';g.fillRect(0,0,w,420)
      g.fillStyle=color;g.fillRect(128,168,64,82)
      g.fillStyle='#715538';g.fillRect(96,300,51,72)
      return c.toDataURL()
    }
    const tx=db.transaction('kv_store','readwrite'),store=tx.objectStore('kv_store')
    const [h,r,d]=await Promise.all([history,review,recipe].map(k=>new Promise<any>(ok=>{
      const q=store.get(k);q.onsuccess=()=>ok(q.result)
    })))
    const original={id:'original',batchId:'example',createdAt:1,provider:'runninghub-cn',model:'2103914608196145154',prompt:'offline',imageUrl:paint('#b86747'),recipeSummary:'before'}
    if(operation==='init'){
      localStorage.pose_atlas_api_config_v3=JSON.stringify({activeProvider:'runninghub-cn',providers:{'runninghub-cn':{apiKey:'fixture-only'}}})
      store.put([original],history)
      store.put({[source]:{issues:[],active:0,points:[
        {kind:'hand',box:{x:.4,y:.4,width:.2,height:.2},done:false},
        {kind:'face',box:{x:.5,y:.15,width:.12,height:.12},done:true},
        {kind:'shoe',box:{x:.3,y:.71,width:.16,height:.18},done:false},
      ]}},review)
    }
    if(operation==='resize'||operation==='done'){
      // A local stand-in for a returned and saved masked generation.
      const child={...original,id:'next',createdAt:2,recipeSummary:'after',imageUrl:paint('#38a88f',operation==='resize'?380:320),
        snapshot:{recipe:d,prompt:'repair',settings:{activeProvider:'runninghub-cn'},models:{'runninghub-cn':{model:'2103914608196145154',customModel:''}}}}
      store.put([child,original],history)
    }
    await new Promise<void>((ok,no)=>{tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error)})
    db.close()
    return {count:h?.length,stamp:d?.editBranch?.surveyStamp,original:r?.[source]?.points,next:r?.[target]?.points}
  },{operation,source,target})
  const b=(name:string,scope=page)=>scope.getByRole('button',{name,exact:true})
  await inspect('init')
  await page.goto(origin+'/history?survey=example')
  await b('按框局部修图').click()
  const brush=page.getByRole('dialog',{name:'局部修图'})
  await brush.locator('canvas').waitFor()
  await brush.locator('canvas').click()
  await b('预览羽化选区').click()
  await brush.getByLabel('RunningHub 地区').selectOption('runninghub-cn')
  await brush.getByRole('checkbox',{name:/我确认生成时/}).check()
  await b('保存蒙版草稿').click()
  await page.waitForURL(/\/studio$/)
  const draft=await inspect('read')
  assert.equal(draft.stamp.parent,source);assert.equal(draft.stamp.index,0)
  assert.equal(draft.count,1);assert.equal(draft.next,undefined)
  assert.equal(draft.original.filter((p:any)=>!p.done).length,2)
  console.log('PASS: real brush -> local draft, no send, 3 parent regions unchanged. No new version fabricated by saving.')
  await inspect('resize')
  await page.goto(origin+'/history')
  await b('返修接力').click()
  await page.getByText(/尺寸或方向变化/).waitFor()
  assert.ok(await b('以新版继续').isDisabled())
  await b('取消').click()
  assert.equal((await inspect('read')).next,undefined)
  await inspect('done')
  await page.reload()
  await b('返修接力').click()
  await page.getByText(/剩余 1 处/).waitFor()
  assert.ok(await b('以新版继续').isDisabled())
  await page.getByRole('checkbox',{name:/上一处已修好/}).check()
  if(process.env.T8_PHOTO_QA)await page.getByRole('dialog',{name:'返修接力'}).screenshot({path:join(process.env.T8_PHOTO_QA,'relay.png')})
  await b('以新版继续').click()
  await b('1 · 鞋脚').waitFor()
  const after=await inspect('read')
  assert.deepEqual(after.original,draft.original)
  assert.deepEqual(after.next,[draft.original[2]])
  await page.reload()
  await b('返修接力').click()
  await page.getByText(/新版已有标记/).waitFor()
  assert.ok(await b('以新版继续').isDisabled())
  assert.deepEqual(errors,[])
  console.log('PASS: resized child blocked, accepted same-size simulated child carries only unfinished shoe, unchanged parent. Refuses duplicate/overwrite, zero requests.')
}catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(-800))
  throw e
}finally{await browser.close()}
