// UI test: explicit reference roles, a versioned series/draft link and loss recovery.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const origin=process.env.STUDIO_TEST_URL!
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:990},serviceWorkers:'block'})
page.setDefaultTimeout(6800)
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
  await page.goto(origin+'/fixture')
  await page.evaluate(()=>{
    const c=document.createElement('canvas')
    c.width=240;c.height=340
    const ctx=c.getContext('2d')!
    const [face,a,b]=['#747ca6','#ce7744','#daced9'].map(color=>{
      ctx.fillStyle=color;ctx.fillRect(0,0,240,340);return c.toDataURL()
    })
    const portrait={id:'self-1',标题:'demo',source:'upload',原图:face,缩略图:face,宽:240,高:340}
    localStorage.pose_atlas_api_config_v3=JSON.stringify({activeProvider:'runninghub-cn',providers:{'runninghub-cn':{apiKey:'offline-fiction'}}})
    localStorage.pose_atlas_recipe_v3=JSON.stringify({portrait,pose:null,costume:null,extraImages:[{id:'a',name:'extra a',url:a},{id:'b',name:'extra b',url:b}]})
  })
  const inspect=async(action='')=>page.evaluate(async action=>{
    const db=await new Promise<IDBDatabase>((ok,no)=>{
      const req=indexedDB.open('pose_atlas_studio_db',1)
      req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)
    })
    const tx=db.transaction('kv_store','readwrite'),store=tx.objectStore('kv_store')
    const draftKey='pose_atlas_named_drafts_v1'
    const [h,d]=await Promise.all(['t8_photo_series_1',draftKey].map(k=>new Promise<any>(ok=>{
      const req=store.get(k);req.onsuccess=()=>ok(req.result)
    })))
    if(action==='change'){
      d[0].draft.prompt='different'
      store.put(d,draftKey)
    }else if(action==='remove')store.put([],draftKey)
    await new Promise<void>((ok,no)=>{tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error)})
    db.close()
    return {card:h[0],id:d[0]?.id}
  },action)
  const b=(name:string,within=page)=>within.getByRole('button',{name,exact:true})
  await page.goto(origin+'/studio')
  const prompt=page.getByLabel('提示词编辑器',{exact:true})
  const extra=(n:number)=>page.getByLabel('附图 '+n+' 用途',{exact:true})
  await extra(1).selectOption('lighting')
  await extra(2).selectOption('scene')
  assert.match(await prompt.inputValue(),/仅参考图2的光线.*\n• 附图用途：仅参考图3的场景/)
  await b('前移附图 2').click()
  assert.equal(await extra(1).inputValue(),'scene')
  assert.match(await prompt.inputValue(),/仅参考图2的场景.*\n• 附图用途：仅参考图3的光线/)
  await b('移除附图 1').click()
  assert.match(await prompt.inputValue(),/仅参考图2的光线/)
  assert.doesNotMatch(await prompt.inputValue(),/仅参考图3/)
  await prompt.fill('keep this handwritten line')
  await extra(1).selectOption('accessory')
  assert.equal(await prompt.inputValue(),'keep this handwritten line')
  await b('同步用途句').click()
  const text=await prompt.inputValue()
  assert.match(text,/^keep this handwritten line\n• 附图用途：仅参考图2的配饰/)
  console.log('PASS: reorder, delete and renumber; handwritten text never overwritten, explicit sync.')
  await b('草稿架').click()
  const drafts=page.getByRole('dialog',{name:/草稿架/})
  await drafts.getByLabel('草稿名称').fill('north-light')
  await b('保存当前草稿').click()
  await b('预览并恢复').waitFor()
  await page.keyboard.press('Escape')
  const dlg=page.getByRole('dialog',{name:'写真导演',exact:true})
  const details=dlg.locator('summary').filter({hasText:'系列卡'}).first()
  await b('写真导演').click()
  await b('同组再抽',dlg).click()
  await dlg.getByLabel('计划轮数').fill('3')
  await b('预览计划',dlg).click()
  await details.click()
  await dlg.getByLabel('系列名称').fill('three-light')
  await dlg.getByLabel('关联草稿').selectOption({label:'north-light · v1'})
  await b('另存',dlg).click()
  await b('系列卡预览',dlg).waitFor()
  const {card,id}=await inspect()
  assert.equal(card.draft.id,id)
  assert.deepEqual(Object.keys(card.draft).sort(),['digest','id','revision','updatedAt'])
  assert.doesNotMatch(JSON.stringify(card),/north-light|data:image|handwritten|offline-fiction/)
  await page.keyboard.press('Escape')
  await b('移除附图 1').click()
  await prompt.fill('do not discard')
  await b('写真导演').click()
  await details.click()
  await b('系列卡预览',dlg).click()
  const preview=page.getByRole('dialog',{name:/系列卡预览/})
  await preview.getByText('当前参考与原计划不同').waitFor()
  await b('恢复关联草稿',preview).waitFor()
  if(process.env.T8_PHOTO_QA)await preview.screenshot({path:join(process.env.T8_PHOTO_QA,'linked-draft.png')})
  await b('取消',preview).click()
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(),'do not discard')
  await b('写真导演').click()
  await details.click()
  await b('系列卡预览',dlg).click()
  await b('恢复关联草稿',preview).click()
  await preview.waitFor({state:'hidden'})
  await b('载入计划',dlg).click()
  await dlg.locator('article').nth(2).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(),text)
  assert.equal(await extra(1).inputValue(),'accessory')
  for(const task of ['change','remove']){
    await inspect(task)
    await page.reload()
    await b('写真导演').click()
    await details.click()
    await b('系列卡预览',dlg).click()
    await preview.getByText(/关联草稿已更改、移除或受限/).waitFor()
    assert.equal(await preview.getByRole('listitem').count(),3)
    assert.equal(await b('恢复关联草稿',preview).count(),0)
  }
  assert.deepEqual(errors,[])
  console.log('PASS: opaque draft link, inspect/cancel, restore complete, reopen three rows. Reused revision and deleted draft do not restore or hide the series. 0 submits.')
}catch(e){
  console.error(errors,(await page.locator('body').innerText()).slice(-930));throw e
}finally{await browser.close()}
