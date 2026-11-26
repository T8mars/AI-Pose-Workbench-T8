// Synthetic work, fake credentials and a blocked network. Uses the real browser raster decoder.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const { readFile, copyFile } = require('node:fs/promises')
const { join } = require('node:path')
const { unzipSync } = require('fflate')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)
const origin = 'http://127.0.0.1:4200'

async function main() {
  const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4200','--strictPort'],{windowsHide:true})
  let log='',browser
  server.stdout.on('data',b=>log+=b)
  server.stderr.on('data',b=>log+=b)
  try {
    for(let i=0;i<70&&!log.includes('127.0.0.1:4200');i++) {
      if(server.exitCode!==null) throw Error(log)
      await wait(150)
    }
    assert.match(log,/127\.0\.0\.1:4200/)
    browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE})
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1300,height:850}})
    page.setDefaultTimeout(9000)
    const calls=[]
    await page.route('**/api/**',route=>{calls.push(route.request().url());return route.abort()})
    await page.route('https://*.invalid/**',route=>{ calls.push(route.request().url());return route.abort() })
    await page.route('https://u.authbox.cn/**',route=>route.abort())
    await page.route(origin+'/work-pack-fixture',route=>route.fulfill({contentType:'text/html',body:'<title>fixture</title>'}))
    await page.goto(origin+'/work-pack-fixture')
    await page.evaluate(async()=>{
      localStorage.setItem('pose_atlas_api_config_v3',JSON.stringify({providers:{seedance:{apiKey:'fixture-private-key'}}}))
      function image(fill,width) {
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=20
        const ctx=canvas.getContext('2d');ctx.fillStyle=fill;ctx.fillRect(0,0,width,20);return canvas.toDataURL()
      }
      const output=image('#f0211b',30), selected=image('#b0ff25',31), ignored=image('#4551a6',32)
      const prompt=['本机验收画面','fixture-private-key','https://private.invalid/output?signature=value','C:\\Users\\fixture\\sample.png','任务编号 123456789123456'].join('\n')
      const snapshot={recipe:{portrait:null,pose:null,costume:null,extraImages:[
        {id:'one',name:'选中的参考图',url:selected},
        {id:'two',name:'不选的参考图',url:ignored},
        {id:'three',name:'外部参考图',url:'https://private.invalid/asset?signature=value'},
      ]},settings:{activeProvider:'seedance'},models:{seedance:{model:'qwen-image-global-2.1'}},prompt}
      const entry={id:'internal-queue-record',batchId:'internal-batch-fixture',imageUrl:output,provider:'seedance',
        model:'qwen-image-global-2.1',createdAt:1,prompt,recipeSummary:'资料包验收图',
        sourceImageUrl:'https://private.invalid/output?signature=value',snapshot}
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('pose_atlas_studio_db',1)
        request.onupgradeneeded=()=>request.result.createObjectStore('kv_store')
        request.onsuccess=()=>resolve(request.result);request.onerror=reject
      })
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('kv_store','readwrite');tx.objectStore('kv_store').put([entry],'pose_atlas_history_v3')
        tx.oncomplete=resolve;tx.onerror=reject
      })
      db.close()
    })
    await page.goto(origin+'/history')
    await page.getByRole('button',{name:'查看生成记录：资料包验收图'}).click()
    const details=page.getByRole('dialog',{name:'生成记录详情',exact:true})
    await details.getByRole('button',{name:'导出作品资料包',exact:true}).click()
    const exporter=page.getByRole('dialog',{name:'导出作品资料包',exact:true})
    assert.equal(await exporter.getByRole('checkbox',{name:/外部参考图/}).isDisabled(),true)
    await exporter.getByRole('checkbox',{name:/选中的参考图/}).check()
    await exporter.getByRole('checkbox',{name:/附上已过滤/}).check()
    assert.equal(await exporter.getByText('本机验收画面',{exact:true}).count(),1)
    assert.equal(await exporter.getByText(/fixture-private-key/).count(),0)
    const [download]=await Promise.all([page.waitForEvent('download'),exporter.getByRole('button',{name:'确认下载资料包'}).click()])
    await exporter.waitFor({state:'hidden'})
    const path=await download.path()
    if(process.env.PACK_TEST_EVIDENCE) await copyFile(path,join(process.env.PACK_TEST_EVIDENCE,'synthetic-work-pack.zip'))
    const files=unzipSync(await readFile(path))
    assert.deepEqual(Object.keys(files).sort(),['images/output.png','images/ref-01.png','manifest.json'])
    const manifest=JSON.parse(Buffer.from(files['manifest.json']).toString('utf8'))
    assert.deepEqual(manifest.refs.map(r=>r.width),[31])
    assert.equal(manifest.output.width,30)
    assert.equal(manifest.prompt,'本机验收画面')
    assert.doesNotMatch(JSON.stringify(manifest),/fixture-private|Users|signature|internal-(queue|batch)|reference\.png/)
    await details.getByRole('button',{name:'Close',exact:true}).click()
    const imported=page.getByRole('button',{name:'查看生成记录：本地资料包作品',exact:true})
    assert.equal(await imported.count(),0)
    await page.getByRole('button',{name:'导入作品资料包',exact:true}).click()
    const importer=page.getByRole('dialog',{name:'导入作品资料包',exact:true})
    await importer.getByLabel('选择资料包 ZIP').setInputFiles({name:'rejected.zip',mimeType:'application/zip',buffer:Buffer.from('not a package')})
    await importer.getByText('资料包格式不正确，未导入任何内容。',{exact:true}).waitFor()
    await importer.getByLabel('选择资料包 ZIP').setInputFiles({name:'review.zip',mimeType:'application/zip',buffer:Buffer.from(await readFile(path))})
    await importer.getByRole('img',{name:'待导入成片'}).evaluate(img=>img.decode())
    await importer.getByRole('img',{name:'附加参考'}).evaluate(img=>img.decode())
    const confirm=importer.getByRole('button',{name:'确认导入资料包',exact:true})
    assert.equal(await confirm.isDisabled(),true)
    assert.equal(await imported.count(),0)
    await importer.getByRole('checkbox',{name:/我已检查图片/}).check()
    await confirm.click()
    await imported.waitFor()
    await page.reload()
    await imported.click()
    await details.getByText('只显示资料包内的参考图，不含原生成任务。',{exact:true}).waitFor()
    await details.getByRole('button',{name:'附加参考',exact:true}).waitFor()
    // Opening history normally can render existing references, but export/import should never fetch a provider.
    // The original details pane renders optional snapshot thumbnails itself, so count external calls only if
    // they were caused by export/import rather than the existing history preview.
    assert.ok(calls.every(url=>url==='https://private.invalid/asset?signature=value'),calls.join(','))
    assert.equal(calls.some(url=>url.includes('/api/')),false)
    console.log('Directory-free ZIP: one synthetic output plus one chosen reference, optional text filtered; invalid ZIP rejected, preview and acknowledgement required, verified history survives reload; no provider or publication API calls.')
  } finally {if(browser) await browser.close();server.kill()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
