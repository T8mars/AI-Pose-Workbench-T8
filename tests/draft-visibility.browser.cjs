// Verify the recipe dock and studio against the same synthetic, persisted
// drafts, with local-only navigation and an in-memory clipboard stub.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const base = process.env.STUDIO_TEST_URL
const catalog = require('../src/api/maintainedAssets.json')
const portrait = { ...catalog.portrait[0], id:'TEST-FACE', 标题:'自建测试脸', 缩略图:'assets/test-face.png', 原图:'assets/test-face.png' }
const costume = { ...catalog.costume.find(x => x.敏感), id:'TEST-MARKED', 服装名称:'受限记录', 缩略图:'assets/test-mark.png', 原图:'assets/test-mark.png', 预览图:'assets/test-mark.png' }
const hair = { style:'低马尾', length:'长发', color:'茶棕', fringe:'' }
const message = '这份草稿含私密内容，请先解锁当前会话。'
async function main(){
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
  try {
    const results=[]
    for (const mode of ['open','private','sensitive']) {
      const recipe={portrait,costume:mode==='sensitive'?costume:null,pose:null,extraImages:[],privateLocal:mode==='private'}
      const page=await browser.newPage({locale:'zh-CN',viewport:{width:1440,height:970}})
      page.setDefaultTimeout(9000)
      const images=[],unexpected=[],errors=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.origin!==base)return route.abort()
        if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<title>Local test</title>'})
        if(/^\/(?:api|comfy)\//.test(url.pathname)){unexpected.push(url.pathname);return route.abort()}
        if(url.pathname.startsWith('/data/'))return route.fulfill({json:[]})
        if(url.pathname.startsWith('/assets/test-')){
          images.push(url.pathname)
          return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aUkAAAAASUVORK5CYII=','base64')})
        }
        return route.continue()
      })
      await page.addInitScript(()=>{
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
      })
      await page.goto(base+'/fixture')
      await page.evaluate(async ({recipe,hair})=>{
        localStorage.setItem('pose_atlas_api_config_v3',JSON.stringify({activeProvider:'runninghub-cn',hair}))
        const db=await new Promise((ok,bad)=>{
          const open=indexedDB.open('pose_atlas_studio_db',1)
          open.onupgradeneeded=()=>open.result.createObjectStore('kv_store')
          open.onsuccess=()=>ok(open.result)
          open.onerror=()=>bad(open.error)
        })
        const tx=db.transaction('kv_store','readwrite')
        tx.objectStore('kv_store').put(recipe,'pose_atlas_recipe_v3')
        tx.objectStore('kv_store').put('手写构图 [[ref:portrait]]','pose_atlas_draft_prompt_v1')
        await new Promise((ok,bad)=>{tx.oncomplete=ok;tx.onabort=()=>bad(tx.error)})
        db.close()
      },{recipe,hair})
      const ready=async ()=>{
        await page.getByRole('button',{name:'待处理任务',exact:true}).click()
        await page.getByText('暂无待处理任务',{exact:true}).waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({state:'hidden'})
      }
      await page.goto(base+'/portraits')
      await ready()
      const button=page.getByRole('button',{name:'复制提示词',exact:true})
      const copyVisible=await button.isVisible()
      let correct=false
      if(copyVisible && mode==='open'){
        await button.click()
        await page.waitForFunction(()=>window.copied!==undefined)
        const text=await page.evaluate(()=>window.copied)
        correct=text.includes('手写构图 图1') && text.includes('低马尾') && text.split('• 发型设计：').length===2
      }
      await page.goto(base+'/studio')
      await ready()
      const blocked=await page.getByText(message,{exact:true}).isVisible()
      const exposed=await page.locator('img[src*="/assets/test-"]').count()
      results.push({mode,copyVisible,correct,blocked,exposed,reads:images.length})
      if (mode !== 'open') {
        const blank=page.getByRole('button',{name:'空白配方',exact:true})
        page.once('dialog',dialog=>dialog.dismiss())
        await blank.click()
        assert(await blank.isVisible(), 'cancel must leave the saved draft locked')
        page.once('dialog',dialog=>dialog.accept())
        await blank.click()
        const undo=page.getByRole('button',{name:'撤销配方恢复',exact:true})
        await undo.waitFor()
        assert(!(await page.locator('textarea').evaluateAll(nodes=>nodes.map(node=>node.value))).join('').includes('手写构图'))
        page.once('dialog',dialog=>dialog.accept())
        await undo.click()
        await page.getByText('安全模式下不能撤销到包含敏感素材的草稿。',{exact:true}).waitFor()
        const saved=await page.evaluate(async ()=>{
          const db=await new Promise((ok,bad)=>{
            const request=indexedDB.open('pose_atlas_studio_db',1)
            request.onsuccess=()=>ok(request.result)
            request.onerror=()=>bad(request.error)
          })
          try{
            const tx=db.transaction('kv_store','readonly'),store=tx.objectStore('kv_store')
            const active=store.get('pose_atlas_recipe_v3'),undo=store.get('pose_atlas_draft_undo_v1'),prompt=store.get('pose_atlas_draft_prompt_v1')
            await new Promise((ok,bad)=>{tx.oncomplete=ok;tx.onabort=()=>bad(tx.error)})
            return [active.result.portrait,active.result.costume,prompt.result,undo.result.recipe.portrait?.id,undo.result.prompt]
          }finally{db.close()}
        })
        assert.deepEqual(saved,[null,null,null,portrait.id,'手写构图 [[ref:portrait]]'])
        assert.equal(images.length,0)
        results.at(-1).undoProtected=true
      }
      assert.deepEqual(errors,[])
      assert.deepEqual(unexpected,[])
      await page.close()
    }
    console.log(JSON.stringify(results))
    assert(results[0].copyVisible && results[0].correct && !results[0].blocked)
    for(const r of results.slice(1))assert(r.blocked && !r.copyVisible && !r.exposed && !r.reads)
  } finally {await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
