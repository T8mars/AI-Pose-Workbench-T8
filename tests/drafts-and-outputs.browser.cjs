// Uses synthetic images and blocks API writes. No account, credentials or paid jobs.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { readFile } = require('node:fs/promises')
const { setTimeout: wait } = require('node:timers/promises')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const { unzipSync } = require('fflate')
const base = 'http://127.0.0.1:4198'

async function main() {
  const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4198', '--strictPort'], { windowsHide: true })
  let log = '', browser
  preview.stdout.on('data', b => log += b)
  preview.stderr.on('data', b => log += b)
  try {
    for (let i=0;i<60 && !log.includes('127.0.0.1:4198');i++) {
      if (preview.exitCode !== null) throw new Error(log)
      await wait(180)
    }
    assert.match(log,/127\.0\.0\.1:4198/)
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, headless: true })
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 940 } })
    page.setDefaultTimeout(8500)
    const writes = [], errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.route('https://**/*', r => r.abort())
    await page.route('**/api/**', r => { writes.push(r.request().method()+' '+r.request().url()); return r.abort() })
    await page.route(base+'/test-fixture', r => r.fulfill({contentType:'text/html',body:'<title>fixture</title>'}))
    await page.goto(base+'/test-fixture')
    const expected = await page.evaluate(async () => {
      const raster = (color, width) => {
        const canvas = document.createElement('canvas'); canvas.height = 26; canvas.width = width
        const ctx = canvas.getContext('2d'); ctx.fillStyle=color; ctx.fillRect(0,0,canvas.width,canvas.height)
        return canvas.toDataURL()
      }
      const [red, blue, green] = [raster('#b0122c',32),raster('#142dee',40),raster('#178249',48)]
      const config={ activeProvider:'seedance', providers: {
        seedance:{apiKey:'test-seedance-only'},
        gpt:{apiKey:'test-unrelated-key',baseUrl:'https://private-not-real.invalid/v1'},
      } }
      localStorage.setItem('pose_atlas_api_config_v3',JSON.stringify(config))
      const recipe={portrait:null,costume:null,pose:null,extraImages:[{id:'fixture-ref',name:'参考',url:red}]}
      const model='qwen-image-global-2.1'
      const snapshot={recipe,prompt:'历史提示词',settings:{activeProvider:'seedance',stylePreset:'realistic',sendStitchedSheet:false},
        models:{seedance:{model,customModel:''}}}
      const records=[red,blue,green].map((imageUrl,index)=>({id:'photo-'+index, model:index===1?'different-model':model,
        provider:'seedance', prompt:'旧配方'+index, recipeSummary:'样张 '+index, createdAt:index+1, imageUrl,
        retained:index===1, snapshot:index===1?undefined:snapshot}))
      const batch={id:'archive-fixture',createdAt:123,snapshot,summary:'mock',paused:false,
        items:records.map((row,i)=>({id:'batch-item-'+i, status:'done',resultId:row.id}))}
      const db=await new Promise((res,rej)=>{
        const request=indexedDB.open('pose_atlas_studio_db',1)
        request.onupgradeneeded=()=>request.result.createObjectStore('kv_store')
        request.onsuccess=()=>res(request.result); request.onerror=rej
      })
      await new Promise((res,rej)=>{
        const tx=db.transaction('kv_store','readwrite'); const kv=tx.objectStore('kv_store')
        kv.put(recipe,'pose_atlas_recipe_v3'); kv.put(records,'pose_atlas_history_v3')
        kv.put({batches:[batch],paused:false},'pose_atlas_seedance_batch_v1')
        tx.oncomplete=res; tx.onerror=rej
      })
      db.close(); return { red, blue, green }
    })
    await page.goto(base+'/studio')
    const shelfButton=page.getByRole('button',{name:'草稿架',exact:true})
    const prompt=page.locator('main textarea').last()
    await prompt.fill('命名草稿 A 的提示词')
    await shelfButton.click()
    const shelf=page.getByRole('dialog',{name:'草稿架'})
    const name=shelf.getByRole('textbox',{name:'草稿名称'})
    await name.fill('配方 Ａ')
    await shelf.getByRole('button',{name:'保存当前草稿'}).click()
    await shelf.getByText('配方 A',{exact:true}).waitFor()
    await page.keyboard.press('Escape')
    await prompt.fill('')
    await shelfButton.click()
    await name.fill('配方 B')
    await shelf.getByRole('button',{name:'保存当前草稿'}).click()
    await shelf.getByText('配方 B',{exact:true}).waitFor()
    await page.keyboard.press('Escape')
    await prompt.fill('待撤销回来的提示词')
    await page.evaluate(async () => {
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('pose_atlas_studio_db',1);req.onsuccess=()=>resolve(req.result);req.onerror=reject})
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('kv_store','readwrite')
        tx.objectStore('kv_store').put({portrait:null,costume:null,pose:null,extraImages:[]},'pose_atlas_recipe_v3')
        tx.oncomplete=resolve;tx.onerror=reject
      })
      db.close()
    })
    await page.reload()
    await shelfButton.click()
    const a=shelf.getByRole('listitem').filter({hasText:'配方 A'})
    const b=shelf.getByRole('listitem').filter({hasText:'配方 B'})
    await a.getByRole('button',{name:'预览并恢复'}).click()
    await shelf.getByText('命名草稿 A 的提示词',{exact:true}).waitFor()
    assert.equal(await prompt.inputValue(),'待撤销回来的提示词')
    await shelf.getByRole('button',{name:'确认恢复草稿'}).click()
    await shelf.waitFor({state:'hidden'})
    assert.equal(await prompt.inputValue(),'命名草稿 A 的提示词')
    await page.getByPlaceholder('备注(如:配饰/背景)').waitFor()
    const config=await page.evaluate(()=>JSON.parse(localStorage.getItem('pose_atlas_api_config_v3')))
    assert.equal(config.providers.seedance.apiKey,'test-seedance-only')
    assert.equal(config.providers.gpt.apiKey,'test-unrelated-key')
    page.once('dialog',d=>d.accept())
    await page.getByRole('button',{name:'撤销配方恢复',exact:true}).click()
    await page.getByText('已撤销配方恢复',{exact:true}).waitFor()
    assert.equal(await prompt.inputValue(),'待撤销回来的提示词')
    assert.equal(await page.getByPlaceholder('备注(如:配饰/背景)').count(),0)
    await shelfButton.click()
    await b.getByRole('button',{name:'预览并恢复'}).click()
    await shelf.getByText('空提示词',{exact:true}).waitFor()
    await shelf.getByRole('button',{name:'确认恢复草稿'}).click()
    await shelf.waitFor({state:'hidden'})
    assert.equal(await prompt.inputValue(),'')
    await prompt.fill('覆盖后的内容')
    await shelfButton.click()
    await name.fill('配方 A')
    await shelf.getByRole('button',{name:'保存当前草稿'}).click()
    await shelf.getByText('用当前配方覆盖这份本地草稿？',{exact:true}).waitFor()
    await shelf.getByRole('button',{name:'确认覆盖草稿'}).click()
    await a.getByRole('button',{name:'预览并恢复'}).click()
    await shelf.getByText('覆盖后的内容',{exact:true}).waitFor()
    await shelf.getByRole('button',{name:'取消',exact:true}).click()
    await b.getByRole('button',{name:'删除草稿'}).click()
    await shelf.getByRole('button',{name:'确认删除草稿'}).click()
    await shelf.getByRole('textbox',{name:'草稿名称'}).waitFor()
    await b.waitFor({state:'hidden'})
    await shelf.getByRole('button',{name:'Close',exact:true}).click()
    await shelf.waitFor({state:'hidden'})
    const archiveBtn=page.getByRole('button',{name:'下载本批保留图（1）',exact:true})
    const [download]=await Promise.all([page.waitForEvent('download'), archiveBtn.click()])
    assert.match(download.suggestedFilename(),/-retained\.zip$/)
    const result=unzipSync(await readFile(await download.path()))
    assert.deepEqual(Object.keys(result),['zzai-02.png'])
    assert.deepEqual(Buffer.from(result['zzai-02.png']),Buffer.from(expected.blue.split(',')[1],'base64'))
    const [all]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'下载整批',exact:true}).click()])
    assert.deepEqual(Object.keys(unzipSync(await readFile(await all.path()))),['zzai-01.png','zzai-02.png','zzai-03.png'])
    await page.goto(base+'/history')
    const tile = id => page.getByRole('listitem').filter({has:page.getByRole('button',{name:'查看生成记录：样张 '+id,exact:true})})
    await tile(0).getByRole('button',{name:'加入成片对比'}).click()
    await tile(1).getByRole('button',{name:'加入成片对比'}).click()
    await tile(2).getByRole('button',{name:'加入成片对比'}).click()
    await page.getByText('最多对比两张，请先移除一张。',{exact:true}).waitFor()
    await page.getByRole('button',{name:'对比两张成片',exact:true}).click()
    const ab=page.getByRole('dialog',{name:'成片 A/B 对比'})
    const aImg=ab.getByRole('img',{name:'成片 A',exact:true}), bImg=ab.getByRole('img',{name:'成片 B',exact:true})
    await aImg.evaluate(img=>img.decode())
    await bImg.evaluate(img=>img.decode())
    assert.equal(await aImg.getAttribute('src'),expected.red)
    assert.equal(await bImg.getAttribute('src'),expected.blue)
    await ab.getByText('至少一张没有完整快照，仅进行画面对比。',{exact:true}).waitFor()
    await ab.getByRole('button',{name:'滑杆',exact:true}).click()
    await ab.getByRole('slider',{name:'成片 A 占比'}).press('ArrowRight')
    for (const width of [1360,390]) {
      await page.setViewportSize({width,height:940})
      assert.equal(await ab.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
    }
    assert.deepEqual(writes,[])
    assert.deepEqual(errors,[])
    console.log('Draft shelf: 2 named drafts persisted on reload; previews atomic; empty prompt, undo, overwrite, delete, and credential preservation verified.')
    console.log('Retained ZIP: one byte-identical selected output at original position; full ZIP: three original output files.')
    console.log('A/B: two distinct decoded results using side-by-side and slider, stale snapshot notice, mobile no overflow. Provider/publication requests: 0.')
  } finally { if(browser) await browser.close(); preview.kill() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
