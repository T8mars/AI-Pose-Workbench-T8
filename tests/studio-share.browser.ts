// Offline customer proof + metadata test against the compiled app. No accounts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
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
    return Array.from({length:12},(_,i)=>{
      g.clearRect(0,0,221,307)
      g.fillStyle='hsl('+i*29+' 80% 40% / 0.5)'
      g.fillRect(30,10,165,284)
      g.fillStyle='#fff';g.font='bold 32px Arial';g.fillText(String(i+1),70,144)
      return c.toDataURL(i===1?'image/jpeg':i===2?'image/webp':'image/png')
    })
  })
  const marker='TEST_ONLY-no-secret-workflow'
  const png=Buffer.from(demo[0].split(',')[1],'base64')
  const body=Buffer.from('Comments\0'+marker),chunk=Buffer.alloc(12+body.length)
  chunk.writeUInt32BE(body.length);chunk.write('tEXt',4);body.copy(chunk,8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  demo[0]='data:image/png;base64,'+Buffer.concat([png.subarray(0,-12),chunk,png.subarray(-12)]).toString('base64')
  const jpg=Buffer.from(demo[1].split(',')[1],'base64')
  const meta=Buffer.from('Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0'+marker,'binary')
  demo[1]='data:image/jpeg;base64,'+Buffer.concat([jpg.subarray(0,2),Buffer.from([255,225,0,meta.length+2]),meta,jpg.subarray(2)]).toString('base64')
  const history=demo.map((url,i)=>({id:'case-'+i,createdAt:1200+i,provider:'seedance',model:'local',imageUrl:url,prompt:'fixture',
    recipeSummary:'demo',batchId:'proof-demo'}))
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
  await page.goto(origin+'/history?survey=proof-demo')
  const b=(name:string,scope=page)=>scope.getByRole('button',{name,exact:true})
  const delivery=page.getByRole('dialog',{name:/分享与回选/})
  const download=async(name:string)=>{
    const [file]=await Promise.all([page.waitForEvent('download'),b(name).click()])
    return {name:file.suggestedFilename(),zip:await readFile(await file.path())}
  }
  const original=Object.values(unzipSync((await download('下载通过图 (12)')).zip))
  assert.equal(original.length,12)
  assert.equal(original.filter(v=>Buffer.from(v).includes(marker)).length,2)
  const open=()=>b('分享与回选 · 本组选片').click()
  await open()
  const copy=unzipSync((await download('下载分享副本')).zip)
  assert.equal(Object.keys(copy).length,12)
  for(const [name,bytes] of Object.entries(copy)){
    assert.ok(name.endsWith('.png'));assert.ok(!Buffer.from(bytes).includes(marker))
    assert.ok(!Buffer.from(bytes).includes('eXIf'))
  }
  const alpha=await page.evaluate(async bytes=>{
    const image=await createImageBitmap(new Blob([Uint8Array.from(bytes)]))
    const c=document.createElement('canvas'),g=c.getContext('2d')!
    c.width=image.width;c.height=image.height;g.drawImage(image,0,0);image.close()
    return [c.width,c.height,g.getImageData(0,0,1,1).data[3],g.getImageData(35,40,1,1).data[3]]
  },Array.from(Object.values(copy)[0]))
  assert.deepEqual(alpha,[221,307,0,128])
  console.log('PASS: 12 passed, zero retained. PNG tEXt and JPEG EXIF markers preserved in originals only; 12 re-encoded PNGs, alpha 0/128.')
  const issued=await download('下载编号小样')
  assert.ok(!issued.zip.includes(marker)&&!issued.zip.includes('case-'))
  const id=issued.name.slice(3,-4)
  assert.match(id,/^S-[A-F0-9]{10}$/)
  await page.reload()
  await open()
  await delivery.getByLabel('本机选片单').selectOption(id)
  const reply=delivery.getByLabel('回选编号')
  for(const bad of ['C02 C02','C13','S-FFFF000000 C02','C00']){
    await reply.fill(bad);await b('预览回选').click();await delivery.getByRole('alert').waitFor()
    assert.equal(await b('确认下载回选原图').count(),0)
  }
  await reply.fill(id+' C10 C02 C07')
  await b('预览回选').click()
  await delivery.getByText(/编号乱序/).waitFor()
  await delivery.getByRole('img',{name:'C02 C07 C10'}).waitFor()
  if(process.env.T8_PHOTO_QA)await delivery.screenshot({path:join(process.env.T8_PHOTO_QA,'contact-sheet.png')})
  const pick=unzipSync((await download('确认下载回选原图')).zip)
  assert.deepEqual(Object.values(pick),[original[1],original[6],original[9]])
  await page.setViewportSize({width:390,height:844})
  assert.ok(await delivery.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1))
  console.log('PASS: local contact sheet survives reload, duplicate/unknown/wrong sheet rejected, unordered response preflight, 3 exact originals.')
  await update({[PRIVACY_MARKS_KEY]:{'result:case-1':true}})
  const n=downloads
  await b('确认下载回选原图').click()
  await delivery.getByRole('alert').waitFor()
  assert.equal(downloads,n)
  await update({[PRIVACY_MARKS_KEY]:{},[key]:[{...history[0],imageUrl:'data:image/png;base64,iVBORw0KGgoABQ=='},...history.slice(1)]})
  await page.reload()
  await open()
  await b('下载分享副本').click()
  await delivery.getByRole('alert').waitFor()
  assert.equal(downloads,n)
  assert.deepEqual(errors,[])
  console.log('PASS: stale privacy and corrupt PNG refused without a fallback. No network, no retention changes.')
} catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(-850));throw e
} finally{await browser.close()}
