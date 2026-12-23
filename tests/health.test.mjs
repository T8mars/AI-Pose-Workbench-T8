import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { classifyMemory, createHealthMonitor, sampleRenderer } from '../electron/health.mjs'

const MiB = 1024 ** 2
test('renderer sample: PID, KiB, private bytes, physical RAM, hysteresis and free RAM', () => {
  const table = [
    { pid: 10, memory: { workingSetSize: 4242 * 1024 } },
    { pid: 13, memory: { workingSetSize: 513 * 1024, privateBytes: 2650 * 1024 } },
  ]
  assert.equal(sampleRenderer(table, 999), null)
  const data = sampleRenderer(table, 13, undefined, 4000*MiB, 16384*MiB)
  assert.equal(data.rendererMiB, 513)
  assert.equal(data.privateMiB, 2650)
  assert.equal(data.pressure, 'warning')
  assert.equal(classifyMemory(1536, 16384, 3000), 'trim')
  assert.equal(classifyMemory(2500, 16384, 3000, 'warning'), 'warning')
  assert.equal(classifyMemory(2299, 16384, 3000, 'warning'), 'trim')
  assert.equal(classifyMemory(3584, 16384, 3000), 'critical')
  assert.equal(classifyMemory(1800, 4096, 1400), 'critical')
  assert.equal(classifyMemory(700, 8192, 380), 'critical')
  assert.equal(classifyMemory(529, 8192, 680), 'warning')
  assert.equal(classifyMemory(200, 8192, 380), 'normal')
})

function mock(t, responses=[], old=false) {
  const root=mkdtempSync(join(tmpdir(),'t8-health-'))
  const marker=join(root,'t8-open-session-v1'), report=join(root,'diag.json')
  if(old)writeFileSync(marker,'open\n')
  const app=new EventEmitter(), window=new EventEmitter(), wc=new EventEmitter()
  const origin='http://127.0.0.1:4273'
  const calls=[],dialogs=[],ipc=new Map()
  Object.assign(app,{
    getPath:()=>root, getVersion:()=>'test', getAppMetrics:()=>[{pid:18,memory:{workingSetSize:151*1024}}],
    quit:()=>{app.emit('before-quit');app.emit('will-quit')},
  })
  Object.assign(wc,{
    isDestroyed:()=>false,isCrashed:()=>false,getOSProcessId:()=>18,send:()=>{},
    session:{clearCache:async()=>calls.push('http-only'),getCacheSize:async()=>88},
    mainFrame:{url:origin+'/studio'},getURL:()=>wc.mainFrame.url,
    forcefullyCrashRenderer:()=>wc.emit('render-process-gone',{}, {reason:'killed',exitCode:9}),
  })
  Object.assign(window,{
    webContents:wc,isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,
    loadURL:async url=>{calls.push(url);wc.mainFrame.url=url},
  })
  const dialog={
    showMessageBox:async(...args)=>{dialogs.push(args.at(-1));return {response:responses.shift()??3}},
    showSaveDialog:async()=>({filePath:report}), showErrorBox:()=>calls.push('error'),
  }
  const ipcMain={handle:(name,func)=>ipc.set(name,func)}
  const call=(key,source=wc,frame=wc.mainFrame)=>ipc.get('health:'+key)({sender:source,senderFrame:frame})
  const start=createHealthMonitor({app,window,dialog,ipcMain,origin,
    isLocal:url=>new URL(url).origin===origin,initialPath:'/studio'})
  t.after(()=>{app.quit();window.emit('closed');rmSync(root,{recursive:true,force:true})})
  return {window,app,wc,origin,calls,dialog,dialogs,call,start,marker,report}
}

test('startup interruption: fresh is consumed once, normal close clears marker', async t=>{
  const s=mock(t,[2],true)
  assert.equal(await s.start(),true)
  assert.equal(await s.call('take-fresh'),true)
  assert.equal(await s.call('take-fresh'),false)
  assert.equal(s.dialogs.length,1)
  assert.equal(existsSync(s.marker),true)
  s.app.quit()
  assert.equal(existsSync(s.marker),false)
})

test('native failure: no replay of URL parameters, no duplicate recovery or automatic request', async t=>{
  const s=mock(t,[1,3])
  await s.start()
  s.wc.emit('did-navigate-in-page',{},s.origin+'/history?token=DO_NOT_INCLUDE',true)
  s.wc.emit('render-process-gone',{}, {reason:'oom',exitCode:27})
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs.length,1)
  assert.equal(s.dialogs[0].defaultId,1)
  assert.deepEqual(s.calls,[s.origin+'/studio',s.origin+'/studio'])
  const status=await s.call('status')
  assert(status.recovered && status.lightSession)
  s.wc.emit('render-process-gone',{}, {reason:'crashed',exitCode:0})
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs[1].defaultId,1)
  assert(existsSync(s.marker),'quitting a crashed window should still allow startup recovery')
})

test('bridge restricted to local top frame + settings. Samples bounded, diagnostic has no page URL or renderer payload.', async t=>{
  const s=mock(t,[0])
  await s.start()
  await assert.rejects(s.call('clear-http'))
  await assert.rejects(s.call('export'))
  await assert.rejects(s.call('status',{}))
  await assert.rejects(s.call('status',s.wc,{url:s.origin+'/studio'}))
  s.wc.mainFrame.url='https://example.invalid/performance'
  await assert.rejects(s.call('clear-http'))
  s.wc.mainFrame.url=s.origin+'/performance?token=NEVER_RECORD'
  assert.equal(await s.call('http-bytes'),88)
  for(let i=0;i<54;i++)await s.call('status')
  await s.call('clear-http')
  assert.equal(s.calls.at(-1),'http-only')
  assert(await s.call('export'))
  const diagnostic=readFileSync(s.report,'utf8')
  assert(!/http|token|NEVER_RECORD|apiKey|prompt|127\.0\.0\.1/i.test(diagnostic))
  assert.equal(JSON.parse(diagnostic).samples.length,36)
})

test('a repeated stall signal cannot postpone the first dialog; waiting re-arms one check', async t=>{
  const s=mock(t,[0,0])
  await s.start()
  t.mock.timers.enable({apis:['setTimeout']})
  s.window.emit('unresponsive')
  t.mock.timers.tick(7500)
  s.window.emit('unresponsive')
  t.mock.timers.tick(2501)
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs.length,1)
  assert.equal(s.calls.length,1)
  t.mock.timers.tick(10001)
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs.length,2)
  assert(!s.dialogs[1].detail.includes('近期多次异常'))
  s.window.emit('responsive')
  t.mock.timers.tick(10001)
  assert.equal(s.dialogs.length,2)
})

test('a stale hang prompt never force-crashes a renderer that has recovered', async t=>{
  const s=mock(t,[1])
  await s.start()
  t.mock.timers.enable({apis:['setTimeout']})
  s.window.emit('unresponsive')
  t.mock.timers.tick(10001)
  assert.equal(s.dialogs.length,1)
  s.window.emit('responsive')
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(s.calls,[s.origin+'/studio'])
  assert.equal((await s.call('status')).recovered,false)
})

test('a crash during a hang dialog keeps its exit code and is recorded only once',async t=>{
  const s=mock(t,[0,1])
  await s.start()
  t.mock.timers.enable({apis:['setTimeout']})
  s.window.emit('unresponsive')
  t.mock.timers.tick(10001)
  s.wc.emit('render-process-gone',{}, {reason:'oom',exitCode:86})
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs.length,2)
  assert.equal(s.dialogs[1].message,'渲染进程内存不足')
  assert.equal(s.calls.length,2)
  s.wc.mainFrame.url=s.origin+'/performance'
  assert(await s.call('export'))
  const {events}=JSON.parse(readFileSync(s.report,'utf8'))
  assert.deepEqual(events.map(e=>[e.reason,e.code]),[['unresponsive',undefined],['oom',86]])
})

test('short stalls do not trigger recovery. A sustained hang can be recovered once, explicitly.', async t=>{
  const s=mock(t,[1])
  await s.start()
  t.mock.timers.enable({apis:['setTimeout']})
  s.window.emit('unresponsive')
  t.mock.timers.tick(9500)
  s.window.emit('responsive')
  t.mock.timers.tick(1000)
  assert.equal(s.dialogs.length,0)
  s.window.emit('unresponsive')
  t.mock.timers.tick(10001)
  await new Promise(r=>setImmediate(r))
  assert.equal(s.dialogs.length,1)
  assert.equal(s.dialogs[0].buttons[0],'继续等待')
  assert.equal(s.calls.length,2)
  assert((await s.call('status')).lightSession)
})
