// Offline customer proof + metadata test against the compiled app. No accounts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { localIdentity } from '../src/lib/localIdentity'
import { PRIVACY_MARKS_KEY } from '../src/lib/manualPrivacy'

const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1350,height:995},serviceWorkers:'block'})
page.setDefaultTimeout(5900)
const errors:string[]=[]
let downloads=0
try{
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  page.on('download',()=>{downloads++})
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
    return Array.from({length:4},(_,i)=>{
      g.clearRect(0,0,221,307)
      g.fillStyle='hsl('+i*29+' 80% 40% / 0.5)'
      g.fillRect(30,10,165,284)
      g.fillStyle='#fff';g.font='bold 32px Arial';g.fillText(String(i+1),70,144)
      return c.toDataURL(i===1?'image/jpeg':i===2?'image/webp':'image/png')
    })
  })
  const history=demo.map((url,i)=>({id:'case-'+i,createdAt:1200+i,provider:'seedance',model:'local',imageUrl:url,prompt:'fixture',
    recipeSummary:'edit '+i,batchId:'independent-'+i,retained:i===0,snapshot:{prompt:'fixture',settings:{activeProvider:'seedance'},
      models:{seedance:{model:'local'}},recipe:{portrait:null,costume:null,pose:null,extraImages:[],editBranch:i?{
        target:'extra',referenceId:'r'+i,restricted:false,parentId:'case-'+(i===3?1:0),
      }:undefined}}}))
  const reviews=Object.fromEntries(history.map(h=>[localIdentity(h.id+':'+h.createdAt),{issues:[],pass:true}]))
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
  await update({[key]:history,'t8_photo_survey_v1':reviews})
  await page.goto(origin+'/history')
  const b=(name:string,scope=page)=>scope.getByRole('button',{name,exact:true})
  const download=async(name:string)=>{
    const [file]=await Promise.all([page.waitForEvent('download'),b(name).click()])
    return {name:file.suggestedFilename(),zip:await readFile(await file.path())}
  }
  await b('对比版本 · 4').last().click()
  const survey=page.getByRole('dialog',{name:/整组选片/})
  const btn=(name:string)=>b(name,survey)
  await btn('下载通过图 (4)').waitFor()
  assert.ok(await btn('下载通过图 (4)').isDisabled())
  await btn('下个版本').click()
  await btn('下个版本').click()
  await btn('下个版本').click()
  await survey.getByText(/#4 · edit 3/).waitFor()
  await btn('交付用这版').last().click()
  await btn('下载通过图 (1)').waitFor()
  await btn('已指定 · 撤回').click()
  assert.ok(await btn('下载通过图 (4)').isDisabled())
  await btn('交付用这版').last().click()
  const selected=Object.values(unzipSync((await download('下载通过图 (1)')).zip))
  assert.equal(selected.length,1)
  assert.equal(Buffer.from(selected[0]).toString('base64'),demo[3].split(',')[1])
  assert.equal(await btn('下载本组保留图 (1)').count(),1)
  for(const width of [1366,390,320]){
    await page.setViewportSize({width,height:width===1366?768:780})
    assert.ok(await survey.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1))
    if(process.env.T8_PHOTO_QA)await page.screenshot({path:join(process.env.T8_PHOTO_QA,'edit-versions-'+width+'.png')})
  }
  const n=downloads
  await update({[PRIVACY_MARKS_KEY]:{'result:case-0':true}})
  await btn('下载通过图 (1)').click()
  await survey.getByRole('alert').first().waitFor()
  assert.equal(downloads,n)
  await update({[PRIVACY_MARKS_KEY]:{},[key]:history.slice(1)})
  await page.reload()
  await b('整组选片 (3)').click()
  await survey.getByText(/缺少原版/).waitFor()
  assert.ok(await btn('下载通过图 (0)').isDisabled())
  assert.equal(downloads,n)
  // A checked, unapproved edit is valid for "checked" only. It must never
  // fall back to the approved parent, nor be labelled as a stale choice.
  await update({[key]:history,'t8_photo_survey_v1':Object.fromEntries(Object.entries(reviews).slice(0,1))})
  await page.setViewportSize({width:390,height:844})
  await page.reload()
  for(const i of [0,1])await page.getByRole('checkbox',{name:'勾选成片 · edit '+i,exact:true}).check()
  await b('查看勾选 (2)').click()
  await btn('对比版本').click()
  await btn('交付用这版').last().click()
  await btn('下载勾选图 (1)').waitFor()
  assert.ok(await btn('下载通过图 (0)').isDisabled())
  const selectedText=await survey.innerText()
  assert.doesNotMatch(selectedText,/版本、范围或通过标记已变/)
  assert.match(selectedText,/指定版未标为通过/)
  const checked=Object.values(unzipSync((await download('下载勾选图 (1)')).zip))
  assert.equal(checked.length,1)
  assert.equal(Buffer.from(checked[0]).toString('base64'),demo[1].split(',')[1])
  await btn('撤回全部指定').click()
  assert.ok(await btn('下载通过图 (1)').isEnabled())
  assert.ok(await btn('下载勾选图 (2)').isDisabled())
  console.log('PASS: checked unapproved edit exported only as checked, no stale warning or approved fallback.')
  assert.deepEqual(errors,[])
  console.log('PASS: 4 edits across batches; chosen 4 only, clear restores conflict, 1 retained unaffected. Missing/private parent stopped export. 1366/390/320.')

} catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(-850));throw e
} finally{await browser.close()}
