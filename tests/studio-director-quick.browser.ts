// Requires a built app at STUDIO_TEST_URL. Clean profile, local swatches, mocked network.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1460,height:940},serviceWorkers:'block'})
page.setDefaultTimeout(9000)
const errors:string[]=[]
const shots:string[]=[]
const dlg=page.getByRole('dialog',{name:'写真导演',exact:true})
const b=(name:string,p=dlg)=>p.getByRole('button',{name,exact:true})
const row=(i:number)=>dlg.locator('article').nth(i-1)
const pose=(i:number)=>row(i).getByRole('button',{name:'第'+i+'轮重抽姿势'}).locator('img').getAttribute('src')
const text=(i:number)=>row(i).locator('p.whitespace-pre-wrap').textContent()
const save=async(name:string)=>{
  const summary=dlg.locator('summary').filter({hasText:'系列卡'}).first()
  if(!await dlg.getByLabel('系列名称').isVisible())await summary.click()
  await dlg.getByLabel('系列名称').fill(name)
  const count=await b('载入计划').count()
  await b('另存').click()
  await b('载入计划').nth(count).waitFor()
}
try{
  let swatches:Buffer[]
  let failDepth=false
  page.on('pageerror',(e:Error)=>errors.push(e.message))
  page.on('dialog',(d:any)=>d.accept())
  await page.route('**/*',async(route:any)=>{
    const req=route.request(),u=new URL(req.url())
    if(u.origin!==origin){errors.push(u.hostname);return route.abort()}
    if(failDepth&&u.pathname.includes('/img/depth/')&&u.pathname.includes('_diag.'))
      return route.fulfill({status:404,body:'test: no depth file'})
    if(u.pathname==='/fixture')return route.fulfill({body:'<html></html>',contentType:'text/html'})
    if(u.pathname==='/api/proxy'){
      const target=req.headers()['x-target-url']
      if(target.endsWith('/v1/files/upload'))return route.fulfill({json:{url:'https://media.seedance.nz/ref.png'}})
      if(req.method()==='POST'&&target.endsWith('/v1/image/generations')){
        const id='mock-'+(shots.push(req.postDataJSON().prompt))
        return route.fulfill({json:{task_id:id}})
      }
      if(/mock-\d+$/.test(target)){
        if(target.endsWith('-1'))await new Promise(r=>setTimeout(r,300))
        const n=Number(target.match(/mock-(\d+)$/)![1])
        return route.fulfill({json:{data:{status:'SUCCESS',result_url:'https://media.seedance.nz/fixture-'+n+'.png'}}})
      }
      const index=target.match(/^https:\/\/media\.seedance\.nz\/fixture-(\d+)\.png$/)
      if(index)return route.fulfill({body:swatches[Number(index[1])-1],contentType:'image/png'})
    }
    if(u.pathname.startsWith('/api/')||req.method()!=='GET'){errors.push(u.pathname);return route.abort()}
    if(u.pathname.startsWith('/data/'))return route.fulfill({json:[]})
    return route.continue()
  })
  await page.goto(origin+'/fixture')
  swatches=(await page.evaluate(async()=>{
    const c=document.createElement('canvas')
    c.width=c.height=128
    const ctx=c.getContext('2d')!
    ctx.fillStyle='#689';ctx.fillRect(0,0,128,128)
    const src=c.toDataURL()
    const portrait={id:'face',source:'upload',原图:src,缩略图:src,标题:'测试样图',宽:128,高:128}
    localStorage.pose_atlas_api_config_v3=JSON.stringify({providers:{seedance:{apiKey:'fixture-only',baseUrl:'https://www.zzai.app'}}})
    const set=Array.from({length:12},(_,i)=>{
      ctx.fillStyle='hsl('+(i*23)+',40%,57%)';ctx.fillRect(0,0,128,128)
      const image=c.toDataURL(),name='STYLE-'+(i+1)
      return {id:'s-'+i,source:'upload',原图:image,缩略图:image,预览图:image,宽:128,高:128,服装名称:name,关键词:name,标签:[],分类:'上传',检索:name}
    })
    const pose={id:'pose',source:'upload',原图:src,缩略图:src,姿势名称:'pose-a',体系:'上传',分类:'上传',姿势编号:'',角度:'',宽:128,高:128}
    localStorage.pose_atlas_recipe_v3=JSON.stringify({portrait,pose,costume:set[0],extraImages:[]})
    const db=await new Promise<IDBDatabase>((ok,no)=>{const r=indexedDB.open('pose_atlas_studio_db',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv_store');r.onsuccess=()=>ok(r.result);r.onerror=no})
    const tx=db.transaction('kv_store','readwrite')
    tx.objectStore('kv_store').put(set,'pose_atlas_custom_costumes_v1')
    await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no})
    db.close()
    return Array.from({length:8},(_,i)=>{
      ctx.fillStyle='rgb('+(32+24*i)+','+(170-11*i)+','+(204-19*i)+')'
      ctx.fillRect(0,0,128,128)
      return c.toDataURL().split(',')[1]
    })
  })).map((src:string)=>Buffer.from(src,'base64'))

  const capture=async(name:string)=>{if(process.env.T8_COMPARE_DIR)await page.screenshot({path:process.env.T8_COMPARE_DIR+'/director-'+name+'.png'})}
  const open=async()=>{
    await page.goto(origin+'/studio')
    await b('写真导演',page).click()
    await dlg.waitFor()
  }
  const checked=()=>dlg.locator('article').evaluateAll((ns:HTMLElement[])=>ns.flatMap((n,i)=>n.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked?[i+1]:[]))
  await open()
  await b('同姿试衣').click()
  if(!await dlg.getByLabel('排表种子',{exact:true}).isVisible())await dlg.locator('summary[aria-label="排表规则"]').click()
  await dlg.getByLabel('排表种子',{exact:true}).fill('11')
  await dlg.getByLabel('服装换样方式').selectOption('custom')
  await dlg.getByLabel('计划轮数').fill('4')
  await b('预览计划').click()
  await row(4).waitFor()
  const outfit=(n:number)=>row(n).getByRole('button',{name:'第'+n+'轮重抽服装'}).locator('img').getAttribute('src')
  const original=await outfit(2),unchanged=await outfit(3)
  const fit=page.getByRole('dialog',{name:/一镜试衣/})
  await b('一镜试衣',row(2)).click()
  await fit.waitFor()
  await capture('fit')
  const choose=fit.locator('button[aria-pressed=false]')
  for(let i=0;i<2;i++){
    await choose.nth(i+4).click()
    await fit.getByText('已选 '+(i+2)+'/4',{exact:true}).waitFor()
  }
  await b('检查试衣',fit).click()
  await capture('verify')
  assert.equal(shots.length,0)
  assert.equal(await fit.getByRole('checkbox').isChecked(),true)
  await b('确认试拍 3 张',fit).click()
  await b('返回计划',fit).waitFor()
  await b('用这套',fit).nth(1).waitFor({timeout:30000})
  assert.equal(shots.length,3)
  const tested=await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((ok,no)=>{const r=indexedDB.open('pose_atlas_studio_db');r.onsuccess=()=>ok(r.result);r.onerror=no})
    const request=db.transaction('kv_store').objectStore('kv_store').get('pose_atlas_seedance_batch_v1')
    const records:any=await new Promise((ok,no)=>{request.onsuccess=()=>ok(request.result);request.onerror=no})
    db.close()
    return records.batches[0].items.map((it:any)=>it.variant.snapshot.recipe.costume.原图)
  })
  assert.equal(new Set(tested).size,3)
  assert.equal(tested[0],original)
  await capture('results')
  await b('返回计划',fit).click()
  assert.equal(await outfit(2),original)
  await b('一镜试衣',row(2)).click()
  await b('用这套',fit).nth(1).click()
  await fit.waitFor({state:'hidden'})
  assert.equal(await outfit(2),tested[2])
  assert.equal(await outfit(3),unchanged)
  assert.deepEqual(await checked(),[1,3,4])
  await b('撤销调整').click()
  assert.equal(await outfit(2),original)
  assert.deepEqual(await checked(),[1,2,3,4])
  console.log('PASS: wardrobe 3 mock shots, zero prior to consent, reopen via receipts, apply winner only to #2, undo, no rerun.')
  await b('同装换姿').click()
  if(!await dlg.getByLabel('排表种子',{exact:true}).isVisible())await dlg.locator('summary[aria-label="排表规则"]').click()
  await dlg.getByLabel('排表种子',{exact:true}).fill('11')
  await dlg.getByLabel('计划轮数').fill('20')
  await b('预览计划').click()
  await row(20).waitFor()
  const poses=()=>Promise.all(Array.from({length:20},(_,i)=>pose(i+1)))
  const before=await poses()
  await save('first')
  await b('批量改灯').click()
  const edit=page.getByRole('dialog',{name:'批量改灯',exact:true})
  await edit.getByLabel('调整轮次').fill('5-12')
  await edit.getByLabel('批量灯光').selectOption('金色逆光')
  await edit.getByText('改 8 镜，其他 12 镜不动。').waitFor()
  await b('应用到 8 镜',edit).click()
  await edit.waitFor({state:'hidden'})
  await dlg.getByRole('button',{name:/选前 4 轮/}).click()
  await b('保存为待提交').click()
  await b('确认暂存').click()
  await dlg.waitFor({state:'hidden'})
  await open()
  await b('继续上次').waitFor()
  await capture('resume')
  await b('继续上次').click()
  await row(20).waitFor()
  assert.deepEqual(await poses(),before)
  assert.deepEqual(await checked(),[])
  for(let i=1;i<=4;i++)assert.equal(await row(i).getByRole('checkbox').first().isDisabled(),true)
  assert.deepEqual((await Promise.all(Array.from({length:20},(_,i)=>i<4?'':text(i+1)))).flatMap((s,i)=>s.includes('金色逆光')?[i+1]:[]),[5,6,7,8,9,10,11,12])
  await b('批量改灯').click()
  await edit.getByLabel('调整轮次').fill('13-16')
  await edit.getByLabel('批量灯光').selectOption('金色逆光')
  await b('应用到 4 镜',edit).waitFor()
  // A second tab claims round 13 while the dialog is open.
  await page.evaluate(async()=>{
    const key='pose_atlas_seedance_batch_v1'
    const db=await new Promise<IDBDatabase>((ok,no)=>{const r=indexedDB.open('pose_atlas_studio_db');r.onsuccess=()=>ok(r.result);r.onerror=no})
    await new Promise<void>((ok,no)=>{
      const tx=db.transaction('kv_store','readwrite')
      const store=tx.objectStore('kv_store'),request=store.get(key)
      tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error)
      request.onsuccess=()=>{
        const value=request.result
        const progress:any=Object.values(value.shoots).find((p:any)=>p.rounds===20)
        if(!progress){tx.abort();return}
        progress.receipts.push({batchId:'simulated-second-tab',rounds:[13],copies:1})
        store.put(value,key)
      }
    })
    db.close()
    const channel=new BroadcastChannel(key);channel.postMessage({});channel.close()
  })
  await b('重新核对镜头',edit).click()
  await b('应用到 3 镜',edit).waitFor()
  await edit.getByText(/跳过已入队、钉选或缺图：13/).waitFor()
  await b('取消',edit).click()
  assert.equal(await row(13).getByRole('checkbox').first().isDisabled(),true)
  assert.ok(!(await text(14)).includes('金色逆光'))
  console.log('PASS: queue changed during preview, round 13 protected, refreshed count 4 -> 3, cancel made no edits.')
  await dlg.locator('summary').filter({hasText:'系列卡'}).first().click()
  assert.equal(await b('载入计划').count(),1)
  await b('沿用镜头').click()
  await row(1).getByRole('button',{name:'钉选'}).waitFor()
  assert.deepEqual(await poses(),before)
  assert.deepEqual(await checked(),[])
  assert.ok((await text(5)).includes('金色逆光')===false)
  assert.equal(shots.length,3)
  assert.deepEqual(errors,[])
  console.log('PASS: saved then edited card remained intact, 20/8 after reload and 4 occupied; copied original exact 20 public poses with fresh claims and no preselection.')
} catch(e) {
  console.error(await page.getByRole('dialog').last().innerText().catch(()=>'no dialog').then((x:string)=>x.slice(-850)))
  console.error(errors)
  throw e
} finally {await browser.close()}
