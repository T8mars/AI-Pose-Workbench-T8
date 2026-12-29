// Offline customer proof + metadata test against the compiled app. No accounts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1350,height:995},serviceWorkers:'block'})
page.setDefaultTimeout(5900)
const errors:string[]=[]
try{
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  await page.route('**/*',(r:any)=>{
    const req=r.request(), url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'||url.pathname.startsWith('/api/')){
      errors.push(req.method()+' '+url.pathname);return r.abort()
    }
    if(url.pathname==='/fixture')return r.fulfill({body:'<html></html>',contentType:'text/html'})
    return r.continue()
  })
  await page.goto(origin+'/fixture')
  const demo:string[]=await page.evaluate(()=>{
    const c=document.createElement('canvas'),g=c.getContext('2d')!
    c.width=221;c.height=307
    return Array.from({length:12},(_,i)=>{
      g.clearRect(0,0,221,307)
      g.fillStyle='hsl('+i*29+' 80% 40% / 0.5)'
      g.fillRect(30,10,165,284)
      g.fillStyle='#fff';g.font='bold 32px Arial';g.fillText(String(i+1),70,144)
      return c.toDataURL(i===1?'image/jpeg':i===2?'image/webp':'image/png')
    })
  })
  const update=async(data:Record<string,unknown>)=>page.evaluate(async data=>{
    const db=await new Promise<IDBDatabase>((ok,no)=>{
      const req=indexedDB.open('pose_atlas_studio_db',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('kv_store')
      req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)
    })
    const tx=db.transaction('kv_store','readwrite')
    for(const [k,v] of Object.entries(data))tx.objectStore('kv_store').put(v,k)
    await new Promise<void>((ok,no)=>{tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error)})
    db.close()
  },data)
  const key='pose_atlas_history_v3'
  const row=(i:number,ratio:string)=>({id:'cmp-'+i,createdAt:1200+i,provider:'seedance',model:'qwen-image-global-2.1',imageUrl:demo[i],prompt:'fixture',
    recipeSummary:i===0?'fixture':'E:/hidden/location.png',snapshot:{prompt:'fixture',settings:{activeProvider:'seedance',
      seedanceParams:{'qwen-image-global-2.1':{resolution:'1k',ratio}},gptParams:{size:i?'auto':'1024x1536'}},
      recipe:{portrait:null,pose:null,costume:null,extraImages:[]},models:{seedance:{model:'qwen-image-global-2.1'}}}})
  await update({[key]:[row(0,'1:1'),row(1,'3:4')]})
  await page.goto(origin+'/history')
  for(let n=0;n<2;n++)await page.getByRole('button',{name:'加入成片对比'}).nth(n).click()
  await page.getByRole('button',{name:'对比两张成片'}).click()
  const modal=page.getByRole('dialog',{name:'成片 A/B 对比'})
  await modal.getByText('已核对出 1 处不同').waitFor()
  await modal.getByText('3:4 · 1K').waitFor()
  await modal.getByText('1:1 · 1K').waitFor()
  assert.doesNotMatch(await modal.innerText(),/hidden|location.png|1024/)
  for (const width of [1366,390,320]){
    await page.setViewportSize({width,height:width===1366?768:720})
    assert.ok(await modal.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1))
    if(process.env.T8_PHOTO_QA)await page.screenshot({path:join(process.env.T8_PHOTO_QA,'ab-ratio-'+width+'.png')})
  }
  assert.deepEqual(errors,[])
  console.log('PASS: exactly one effective ratio diff, no source path or inactive size. 1366, 390, 320.')

} catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(-850));throw e
} finally{await browser.close()}
