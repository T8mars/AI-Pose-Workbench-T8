// Pass T8_TEST_EXE to test an unpacked build. Isolated profile, mocked native
// picker, real preload/IPC and filesystem. Never contact a generation provider.
const { _electron } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
const { readFile, writeFile, readdir, mkdtemp, mkdir } = require('node:fs/promises')
const { createServer } = require('node:net')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const exe = resolve(process.env.T8_TEST_EXE || 'release-local/win-unpacked/AI 写真创作工作台.exe')
const expected = require('../package.json').version

async function main() {
  const root = await mkdtemp(join(tmpdir(), 't8-ipc-'))
  const profile = join(root, 'profile'), target = join(root,'测试输出 with spaces')
  await mkdir(target)
  async function launch() {
    await new Promise((ok,fail)=>{
      const probe = createServer()
      probe.on('error', fail)
      probe.listen(4273, '127.0.0.1', () => probe.close(ok))
    })
    const app = await _electron.launch({executablePath:exe, timeout:25000,
      args:['--headless','--disable-gpu','--lang=zh-CN','--user-data-dir='+profile]})
    try {
      const page = await app.firstWindow({timeout:15000})
      page.setDefaultTimeout(9000)
      const version = await app.evaluate(({ app, BrowserWindow, dialog }, {profile, target})=>{
        if (app.getPath('userData').replaceAll('\\','/').toLowerCase() !== profile.replaceAll('\\','/').toLowerCase()) {
          throw Error('Expected isolated profile')
        }
        globalThis.__posts=0
        globalThis.__choices=0
        const session = BrowserWindow.getAllWindows()[0].webContents.session
        session.webRequest.onBeforeRequest({urls:['<all_urls>']}, (request,cb)=>{
          const url = new URL(request.url)
          if(request.method==='POST')globalThis.__posts++
          cb({cancel:request.method==='POST'||(['http:','https:'].includes(url.protocol)&&url.hostname!=='127.0.0.1')})
        })
        dialog.showOpenDialog = async (_win, options) => {
          if(!options.properties.includes('openDirectory'))throw Error('Wrong picker type')
          globalThis.__choices++
          return {canceled:false,filePaths:[target]}
        }
        return app.getVersion()
      }, {profile,target})
      assert.equal(version,expected)
      if (page.url().includes('/setup.html')) await page.locator('#starter').click()
      await page.getByRole('textbox',{name:'提示词编辑器'}).waitFor()
      return {app,page}
    } catch(e) {await app.close().catch(()=>{});throw e}
  }
  const request={batchId:randomUUID(),items:[{id:randomUUID(),round:17,copy:2}]}
  const first=await launch()
  let key, filename
  try {
    const {page,app} = first
    const b = name=>page.getByRole('button',{name,exact:true})
    await b('更新日志 · v'+expected).click()
    const log = page.getByRole('dialog', {name:'更新日志'})
    await log.getByText('B站充电专属',{exact:true}).waitFor()
    assert.ok(await log.locator('[data-log-version]').count()>=18)
    await page.keyboard.press('Escape')
    await log.waitFor({state:'detached'})
    await b('写真导演').click()
    const save=page.getByLabel('本批存到文件夹',{exact:true})
    assert.equal(await save.count(),0,'no export controls before preview')
    const plan=page.getByRole('dialog',{name:'写真导演',exact:true})
    await plan.getByRole('button',{name:'全部随机',exact:true}).click()
    await plan.getByRole('button',{name:'1',exact:true}).click()
    await plan.getByRole('button',{name:'预览计划',exact:true}).click()
    await plan.locator('article').first().waitFor()
    await save.waitFor()
    assert.equal(await save.isEnabled(),true)
    await page.keyboard.press('Escape')
    const result=await page.evaluate(async request=>{
      const api=window.batchOutput
      const folder=await api.choose(request)
      if(!folder.token)throw Error('folder: '+JSON.stringify(folder))
      const key={batchId:request.batchId,token:folder.token}
      const canvas=document.createElement('canvas')
      canvas.width=960;canvas.height=480
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#29765a';ctx.fillRect(0,0,canvas.width,canvas.height)
      const data=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),ch=>ch.charCodeAt(0))
      const stage=()=>api.stage({...key,id:request.items[0].id,data})
      const pending=await stage()
      if(!pending.handle)throw Error('stage: '+JSON.stringify(pending))
      const saved=await api.publish(pending.handle)
      if(!saved.saved)throw Error('publish: '+JSON.stringify(saved))
      const repeated=await api.publish((await stage()).handle)
      const cancelled=await stage()
      await api.cancel(cancelled.handle)
      return {folder:folder.folder,key,saved,repeated,check:await api.audit(key)}
    },request)
    key=result.key
    assert.equal(result.repeated.duplicate,true)
    assert.deepEqual(result.check.verified,[request.items[0].id])
    assert.deepEqual(await readdir(join(target,result.folder)),['R017-02.png'])
    filename=join(target,result.folder,'R017-02.png')
    assert.equal(createHash('sha256').update(await readFile(filename)).digest('hex'),result.saved.sha)
    assert.deepEqual(await app.evaluate(()=>[globalThis.__posts,globalThis.__choices]),[0,1])
    console.log('PASS Electron '+expected+', release dialog, native folder, isolated profile, actual IPC PNG, SHA verified, duplicate skipped, cancel cleaned')
  } finally { await first.app.close() }
  const second=await launch()
  try {
    const {page,app}=second
    const check=()=>page.evaluate(key=>window.batchOutput.audit(key),key)
    assert.deepEqual((await check()).verified,[request.items[0].id])
    const result=await page.evaluate(async({key,items})=>{
      const api=window.batchOutput
      const proofs=await api.catalog({...key,items})
      if(!proofs.verified?.length)throw Error('Missing file in IPC catalog')
      const proof=proofs.verified[0]
      const invalid=await api.picture({...key,...proof,round:1,preview:true})
      const thumb=await api.picture({...key,...proof,preview:true})
      const image=await createImageBitmap(new Blob([thumb.data],{type:'image/png'}))
      const size=[image.width,image.height]
      image.close()
      const file=await api.picture({...key,...proof,preview:false})
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',file.data)),x=>x.toString(16).padStart(2,'0')).join('')
      return {proof,size,typed:file.data instanceof Uint8Array&&thumb.data instanceof Uint8Array,digest,invalid:!!invalid.error}
    },{key,items:request.items})
    assert.deepEqual(result.size,[320,160])
    assert.equal(result.proof.sha,result.digest)
    assert.equal(result.digest,createHash('sha256').update(await readFile(filename)).digest('hex'))
    assert.ok(result.typed&&result.invalid)
    assert.deepEqual(Object.keys(result.proof).sort(),['copy','ext','id','round','sha','size'])
    console.log('PASS: restarted Electron read by receipt only, native preview 960x480 => 320x160 PNG, full image SHA identical. No path disclosed. Mismatched exposure rejected.')
    await writeFile(filename,'simulated independent change')
    assert.deepEqual((await check()).verified,[])
    const lost=await page.evaluate(obj=>window.batchOutput.catalog(obj),{...key,items:request.items})
    assert.deepEqual(lost.verified,[])
    assert.ok((await page.evaluate(obj=>window.batchOutput.picture(obj),{...key,...result.proof,preview:false})).error)
    await page.locator('a[href="/characters"]').first().click()
    await page.getByRole('button',{name:'联网加载上游角色卡'}).waitFor()
    await page.reload()
    await page.getByRole('button',{name:'联网加载上游角色卡'}).waitFor()
    assert.ok((await page.evaluate(v=>window.batchOutput.choose(v), request)).error)
    assert.ok((await page.evaluate(obj=>window.batchOutput.catalog(obj),{...key,items:request.items})).error)
    assert.ok((await page.evaluate(obj=>window.batchOutput.picture(obj),{...key,...result.proof,preview:true})).error)
    assert.deepEqual(await app.evaluate(()=>[globalThis.__posts,globalThis.__choices]),[0,0])
    console.log('PASS restart audit, external change detected, character route reload, picker refused outside studio, no POST')
  } finally {await second.app.close()}
}

main().catch(error=>{console.error(error);process.exitCode=1})
