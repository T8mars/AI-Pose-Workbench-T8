import { freemem, totalmem } from 'node:os'
import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MiB = 1024 ** 2
const levels = ['normal', 'trim', 'warning', 'critical']

// Per-renderer values in Electron ProcessMetric.memory are KiB, not JS heap.
// Hysteresis avoids a toast / pause / resume loop close to a boundary.
export function classifyMemory(used, total, free, previous = 'normal') {
  const scale = Math.max(.5, Math.min(1, total / 8192))
  const thresholds = [1536, 2560, 3584].map(n => n * scale)
  const old = levels.indexOf(previous)
  const level = thresholds.filter((n, i) => used >= n - (i < old ? 192 : 0)).length
  const pressure = free < 384 && used >= 640 ? 3 : free < 800 && used >= 480 ? 2 : 0
  return levels[Math.max(level, pressure)]
}

export function sampleRenderer(metrics, pid, previous, free = freemem(), total = totalmem()) {
  const memory = metrics.find(item => item.pid === pid)?.memory
  if (!memory || !Number.isFinite(memory.workingSetSize)) return null
  const rendererMiB = Math.round(memory.workingSetSize / 1024)
  const privateMiB = Number.isFinite(memory.privateBytes) ? Math.round(memory.privateBytes / 1024) : undefined
  const totalMiB = Math.round(total / MiB), availableMiB = Math.round(free / MiB)
  const pressure = classifyMemory(Math.max(rendererMiB, privateMiB ?? 0), totalMiB, availableMiB, previous)
  return { at: Date.now(), rendererMiB, privateMiB, totalMiB, availableMiB, pressure }
}

const reasons = {
  oom:'渲染进程内存不足', crashed:'界面进程意外退出', killed:'界面进程被终止',
  'launch-failed':'无法启动界面进程', 'integrity-failure':'界面进程完整性检查失败',
  unresponsive:'工作台较长时间没有响应', load:'无法载入本地界面',
}
const knownReason = reason => Object.hasOwn(reasons, reason) ? reason : 'crashed'

export function createHealthMonitor({ app, window, dialog, ipcMain, origin, isLocal, initialPath }) {
  const contents = window.webContents
  const marker = join(app.getPath('userData'), 't8-open-session-v1')
  const interrupted = existsSync(marker)
  const events = [], samples = []
  let closing=false, busy=false, lightSession=false, recovered=false, gone=false
  let hangTimer, stall, awaiting, ignoringCrash=false, lastSample=null
  let lastPath=initialPath
  let loadSeq=0, fresh=false
  function mark() {
    try { writeFileSync(marker, 'open\n', { encoding:'ascii' }) } catch { /* low disk space must not block startup */ }
  }
  function alive() { return !closing && !window.isDestroyed() && !contents.isDestroyed() }
  function sample() {
    if (!alive() || contents.isCrashed()) return null
    try {
      const row=sampleRenderer(app.getAppMetrics(), contents.getOSProcessId(), lastSample?.pressure)
      if (!row) return null
      lastSample={ ...row, lightSession, recovered }
      samples.push(lastSample)
      if(samples.length>36)samples.shift()
      return lastSample
    } catch { return null }
  }
  function notify() {
    const row=sample()
    if(!row)return
    // The process may disappear between reading its metrics and dispatch.
    try { if(alive() && isLocal(contents.getURL()))contents.send('health:sample',row) }
    catch { /* render-process-gone owns recovery */ }
  }
  async function report() {
    if (!alive()) return false
    const file=await dialog.showSaveDialog(window,{
      title:'保存匿名诊断报告', defaultPath:'T8-health-'+app.getVersion()+'.json',
      filters:[{name:'JSON',extensions:['json']}],
    })
    if (file.canceled || !file.filePath) return false
    // Explicit allowlist only. Never collect user data, titles, paths or renderer-provided strings.
    await writeFile(file.filePath,JSON.stringify({
      format:1, version:app.getVersion(), electron:process.versions.electron, platform:process.platform,
      arch:process.arch, generatedAt:new Date().toISOString(), events, samples,
    },null,2)+'\n','utf8')
    return true
  }
  function secure(name,operation,settingsOnly=false) {
    ipcMain.handle('health:'+name, async event=>{
      const frame=event.senderFrame
      if(!alive() || event.sender!==contents || !frame || frame!==contents.mainFrame ||
        !isLocal(frame.url) || (settingsOnly && new URL(frame.url).pathname!=='/performance')) {
        throw new Error('仅限工作台本地界面')
      }
      return operation()
    })
  }
  secure('status',sample)
  secure('take-fresh',()=>{const value=fresh;fresh=false;return value})
  secure('export',report,true)
  secure('http-bytes',()=>contents.session.getCacheSize(),true)
  secure('clear-http',()=>contents.session.clearCache(),true)

  async function load(path) {
    const seq=++loadSeq
    gone=false
    lastSample=null
    try { await window.loadURL(origin+path) }
    catch (error) {
      if(!alive() || seq!==loadSeq || error.code==='ERR_ABORTED' || gone) return
      void recover('load',error.errno)
    }
  }
  function clearStall() {
    clearTimeout(hangTimer)
    hangTimer=undefined
    stall=undefined
  }
  function watchStall() {
    if (!stall || hangTimer!==undefined || busy || gone || !alive()) return
    hangTimer=setTimeout(()=>{
      hangTimer=undefined
      if (stall && !busy && alive() && !gone) void recover('unresponsive',undefined,stall.event)
    },10000)
  }
  async function recover(reason,exitCode,recorded) {
    if(!alive()) return
    reason=knownReason(reason)
    const hang=reason==='unresponsive'
    const episode=stall
    if(!hang){clearStall();gone=true}
    const event=recorded??{at:Date.now(),reason,code:Number.isInteger(exitCode)?exitCode:undefined}
    if(!recorded){
      events.push(event)
      if(events.length>12) events.shift()
      if(hang && episode)episode.event=event
    }
    // A crash may arrive while the native wait dialog is on screen. Keep
    // that one event (including its code), not another synthetic failure.
    if(busy){awaiting=event;return}
    busy=true
    const repeated=events.filter(e=>Date.now()-e.at<90000).length>1
    try {
      if(!window.isVisible())window.show()
      if(window.isMinimized())window.restore()
      for (;;) {
        if(!alive() || (hang && episode!==stall))return
        const buttons=hang?['继续等待','低内存恢复','导出诊断','退出']:['恢复工作台','低内存恢复','导出诊断','退出']
        const {response}=await dialog.showMessageBox(window,{
          type:'warning', title:'AI 写真创作工作台 · T8', message:reasons[reason],
          detail:'恢复会重新加载界面并读取最近已保存的草稿。未保存的修改可能丢失。已有任务只核对回执，不会自动重新提交。'+
            (repeated?'\n近期多次异常，建议选择低内存恢复。':''),
          buttons,defaultId:!hang&&(repeated||reason==='oom')?1:0,cancelId:hang?0:3,noLink:true,
        })
        // The app can have become responsive while the OS dialog was open.
        // Never kill that now-healthy renderer for an obsolete notification.
        if(!alive() || (hang && episode!==stall))return
        if(response===2){await report().catch(()=>dialog.showErrorBox('诊断报告','无法写入报告，请选择其他文件夹。'));continue}
        if(response===3){app.quit();return}
        if(response===0 && hang)return
        lightSession=response===1
        recovered=true
        awaiting=undefined
        clearStall()
        if(hang && !contents.isCrashed()) {
          ignoringCrash=true
          contents.forcefullyCrashRenderer()
          return
        }
        void load(lastPath)
        return
      }
    } catch {
      if(alive())dialog.showErrorBox('界面恢复失败','请关闭并重新打开工作台。不要删除本地数据。')
    } finally {
      busy=false
      if(awaiting && alive()){
        const next=awaiting
        awaiting=undefined
        void recover(next.reason,next.code,next)
      } else watchStall()
    }
  }
  contents.on('render-process-gone',(_event,details)=>{
    if(!alive()||details.reason==='clean-exit')return
    if(ignoringCrash){ignoringCrash=false;void load(lastPath);return}
    void recover(details.reason,details.exitCode)
  })
  window.on('unresponsive',()=>{
    if(gone || !alive())return
    stall??={}
    watchStall()
  })
  window.on('responsive',clearStall)
  function remember(_event,url,main=true) {
    if(!main||!isLocal(url))return
    const path=new URL(url).pathname
    // Never replay query strings, deep links or arbitrary navigation on recovery.
    lastPath=path==='/setup.html'?path:'/studio'
  }
  contents.on('did-navigate',(_event,url)=>remember(_event,url))
  contents.on('did-navigate-in-page',remember)
  contents.on('did-finish-load',notify)
  const timer=setInterval(notify,10000)
  timer.unref?.()
  window.on('closed',()=>{clearInterval(timer);clearStall()})
  app.on('before-quit',()=>{closing=true})
  app.on('will-quit',()=>{
    if(!gone&&!ignoringCrash)try {unlinkSync(marker)}catch{}
  })
  return async function start(){
    if(interrupted && initialPath!=='/setup.html'){
      const {response}=await dialog.showMessageBox({
        type:'question', title:'恢复工作台', message:'检测到上次工作台未正常关闭',
        detail:'恢复最近保存的草稿和任务记录，不重复提交。低内存启动会减少同时加载的预览。也可从空白配方开始，上一份草稿可撤销恢复。',
        buttons:['恢复上次工作','低内存启动','空白配方','退出'],defaultId:0,cancelId:3,noLink:true,
      })
      if(response===3){gone=true;app.quit();return false}
      recovered=true;lightSession=response===1
      if(response===2)fresh=true
    }
    mark()
    await load(initialPath)
    return true
  }
}
