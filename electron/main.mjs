import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, shell } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join } from 'node:path'
import { registerBatchOutput } from './batch-output.mjs'
import { createHealthMonitor } from './health.mjs'
import { createGallery } from './gallery.mjs'
import { createWorkbenchServer } from './server.mjs'
import { spawn } from 'node:child_process'
import { downloadDescription, fileMatches, runStartupUpdate, UpdateCacheError } from './update.mjs'
import { createRestartReservation, restartMessage } from './restart.mjs'
import { UPDATE_PUBLIC_KEY } from './update-trust.mjs'
import maintained from '../src/api/maintainedAssets.json' with { type: 'json' }
import { GALLERY_REVISION } from '../scripts/gallery-source.mjs'

const profileOverride = app.commandLine.getSwitchValue('user-data-dir')
if (isAbsolute(profileOverride)) app.setPath('userData', profileOverride)
const port = 4273
const origin = 'http://127.0.0.1:' + port
const token = randomBytes(32).toString('hex')
let window
let server
let updateStatus

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.whenReady().then(openWorkbench).catch((error) => {
    dialog.showErrorBox('AI 写真创作工作台 · T8', error.code === 'EADDRINUSE'
      ? '端口 4273 已被占用。关闭占用端口的程序后再打开工作台。'
      : '工作台启动失败。\n' + error.message)
    app.quit()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => server?.close())
}

async function openWorkbench() {
  const catalog = createHash('sha256').update(GALLERY_REVISION).update(JSON.stringify(maintained)).digest('hex')
  const gallery = createGallery(app.getPath('userData'), (url, options) => net.fetch(url, options), {
    catalog, bundled: join(app.getAppPath(), 'dist'),
  })
  await gallery.initialize()
  server = createWorkbenchServer({ bundle: app.getAppPath(), gallery, token, port })
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })

  const versionSuffix = ' v' + app.getVersion()
  const versionedTitle = (title) => {
    const text = title?.trim() || 'AI 写真创作工作台 · T8'
    return text.endsWith(versionSuffix) ? text : text + versionSuffix
  }
  window = new BrowserWindow({
    title: versionedTitle(),
    width: 1480, height: 1000, minWidth: 820, minHeight: 600,
    backgroundColor: '#f6f6f5', autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: app.getAppPath() + '/electron/preload.cjs',
      nodeIntegration: false, contextIsolation: true, sandbox: true,
    },
  })
  // Renderer titles (including setup and later navigation) otherwise replace the
  // native window caption and its Windows taskbar preview.
  window.on('page-title-updated', (event, title) => {
    event.preventDefault()
    window.setTitle(versionedTitle(title))
  })
  const contents = window.webContents
  const session = contents.session
  session.webRequest.onBeforeSendHeaders({ urls: [origin + '/*', 'ws://127.0.0.1:' + port + '/*'] }, (details, callback) => {
    const headers = details.requestHeaders
    if (details.webContentsId === contents.id) headers['X-T8-Desktop-Session'] = token
    callback({ requestHeaders: headers })
  })

  const pages = new Set(['/', '/studio', '/poses', '/portraits', '/costumes', '/characters', '/guide', '/history', '/gallery', '/settings', '/performance', '/setup.html'])
  const isLocal = (url) => {
    if (!URL.canParse(url)) return false
    const target = new URL(url)
    return target.origin === origin && pages.has(target.pathname)
  }
  session.setPermissionRequestHandler((sender, permission, callback, details) =>
    callback(sender === contents && permission === 'clipboard-sanitized-write' && details.isMainFrame && isLocal(details.requestingUrl)))
  session.setPermissionCheckHandler((sender, permission, requestingOrigin, details) =>
    sender === contents && permission === 'clipboard-sanitized-write' && requestingOrigin === origin && details.isMainFrame)
  contents.on('will-navigate', (event, url) => { if (!isLocal(url)) event.preventDefault() })
  contents.on('will-redirect', (event, url) => { if (!isLocal(url)) event.preventDefault() })
  contents.setWindowOpenHandler(({ url }) => {
    if (URL.canParse(url) && new URL(url).protocol === 'https:') void shell.openExternal(url).catch(() => {})
    return { action: 'deny' }
  })

  function handle(channel, operation) {
    ipcMain.handle(channel, (event) => {
      if (event.sender === contents && event.senderFrame?.url === origin + '/setup.html' &&
          event.senderFrame === contents.mainFrame) return operation()
      throw new Error('该操作只可在图库初始化页面使用')
    })
  }
  handle('gallery:status', () => gallery.status)
  handle('gallery:sync', () => gallery.sync())
  handle('gallery:starter', () => gallery.useStarter())
  handle('gallery:choose', async () => {
    const chosen = await dialog.showOpenDialog(window, { title: '选择包含 data、img 和 thumbs 的图库目录', properties: ['openDirectory'] })
    if (!chosen.canceled) {
      try {
        await gallery.useDirectory(chosen.filePaths[0])
      } catch {
        return '无法读取该目录。请选择包含完整 data、img、thumbs 的图库根目录。'
      }
    }
  })
  function diagnosticsFrame(event) {
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame || !isLocal(event.senderFrame?.url) || new URL(event.senderFrame.url).pathname !== '/settings') {
      throw new Error('Diagnostics are only available in local settings')
    }
  }
  ipcMain.handle('desktop:show-update', async event => {
    diagnosticsFrame(event)
    const ready = updateStatus
    if (!ready || ready.stage !== 'ready' || !await fileMatches(ready.filename,ready.expected)) {
      if (ready?.stage === 'ready') updateStatus = undefined
      return false
    }
    diagnosticsFrame(event)
    shell.showItemInFolder(ready.filename)
    return true
  })
  ipcMain.handle('desktop:diagnostics', (event) => {
    diagnosticsFrame(event)
    const { path: galleryPath, mode: galleryMode } = gallery.storageStatus()
    const portable = process.env.PORTABLE_EXECUTABLE_FILE
    return { version: app.getVersion(), executable: portable && isAbsolute(portable) ? portable : process.execPath,
      profile: app.getPath('userData'), galleryPath, galleryMode,
      update: updateStatus && {stage:updateStatus.stage, version:updateStatus.version} }
  })
  registerBatchOutput({ipcMain,dialog,shell,nativeImage,window,profile:app.getPath('userData'),isLocal})
  let storageDialog = false
  function storage(channel, operation, allowSetup = false) {
    ipcMain.handle('gallery-storage:' + channel, async event => {
      if (event.sender !== contents || event.senderFrame !== contents.mainFrame ||
          !isLocal(event.senderFrame?.url)) throw new Error('此操作只可在本地图库设置中使用')
      const page = new URL(event.senderFrame.url).pathname
      if (page !== '/settings' && !(allowSetup && page === '/setup.html')) {
        throw new Error('此操作只可在本地图库设置中使用')
      }
      if (channel === 'status') return operation()
      if (storageDialog) return { error: '已有图库操作正在进行，请稍候。' }
      storageDialog = true
      try { return await operation() }
      catch (error) {
        const simple = {
          ENOSPC: '目标磁盘空间不足',
          EEXIST: '目标文件已存在，请另存为一个新文件',
          EACCES: '没有读取或写入权限',
          EPERM: '没有读取或写入权限，或文件正被占用',
          ENOENT: '找不到图库目录或备份文件',
        }
        return { error: simple[error.code] || error.message || '操作未完成' }
      } finally { storageDialog = false }
    })
  }
  const filters = [{ name: 'T8 图库备份 (*.t8gallery.tar.gz)', extensions: ['gz'] }]
  const chooseParent = title => dialog.showOpenDialog(window, { title, properties: ['openDirectory', 'createDirectory'] })
  storage('status', () => gallery.storageStatus())
  storage('move', async () => {
    const picked = await chooseParent('选择新图库目录（会创建独立的 T8-Gallery 子目录）')
    if (picked.canceled || !picked.filePaths[0]) return null
    const from = gallery.storageStatus()
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', buttons: ['迁移图库', '取消'], defaultId: 1, cancelId: 1,
      message: '把内置图库迁移到所选磁盘？',
      detail: '当前：' + (from.path || '应用随包图库') + '\n目标：' + picked.filePaths[0] +
        '\n\n先复制并逐文件校验，再切换。' +
        (from.canCleanSource ? '切换后只清理校验通过的应用自管旧图库文件。' : '随包资源或手动导入的源目录会保留。'),
    })
    return response === 0 ? gallery.move(picked.filePaths[0]) : null
  })
  storage('export', async () => {
    const picked = await dialog.showSaveDialog(window, {
      title: '导出内置图库备份', defaultPath: 'AI-Pose-Workbench-T8.t8gallery.tar.gz', filters,
    })
    if (picked.canceled || !picked.filePath) return null
    const path = picked.filePath.toLowerCase().endsWith('.t8gallery.tar.gz') ? picked.filePath
      : picked.filePath.replace(/\.gz$/i, '') + '.t8gallery.tar.gz'
    return await gallery.exportBackup(path)
  })
  storage('import', async () => {
    const picked = await dialog.showOpenDialog(window, { title: '选择 T8 图库备份', filters, properties: ['openFile'] })
    if (picked.canceled || !picked.filePaths[0]) return null
    const parent = await chooseParent('选择备份恢复位置（不会覆盖已有图库）')
    if (parent.canceled || !parent.filePaths[0]) return null
    return await gallery.importBackup(picked.filePaths[0], parent.filePaths[0])
  }, true)
  window.once('ready-to-show', () => window.show())
  const start = createHealthMonitor({ app, window, dialog, ipcMain, origin, isLocal,
    initialPath:gallery.mode === 'setup' ? '/setup.html' : '/studio' })
  if (!await start()) return
  if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64') void checkAtStartup(window, createRestartReservation({
    ipc: ipcMain, contents, isWorkbenchPage: url => isLocal(url) && new URL(url).pathname !== '/setup.html',
  }))
}


async function checkAtStartup(owner, reserveRestart) {
  let approved = false
  const portable = process.env.PORTABLE_EXECUTABLE_FILE
  const folder = portable && isAbsolute(portable)
    ? dirname(portable)
    : join(app.getPath('downloads'), 'AI Pose Workbench T8')
  async function ask(options) {
    if (owner.isDestroyed()) return false
    const { response } = await dialog.showMessageBox(owner, options)
    return response === 0 && !owner.isDestroyed()
  }
  try {
    const outcome = await runStartupUpdate({
      // Electron net.fetch cancels manual redirects; Node fetch exposes Location for the pinned CDN check.
      fetcher: (url, options) => globalThis.fetch(url, options),
      currentVersion: app.getVersion(), publicKey: UPDATE_PUBLIC_KEY, directory: folder,
      cacheRoot: join(process.env.LOCALAPPDATA || app.getPath('userData'), 'T8-Pose-Workbench','verified-releases'),
      onStatus: (stage,version,filename,expected) => { updateStatus = {stage,version,filename,expected} },
      confirm: async (update,plan) => {
        approved = await ask({
          type: 'info', title: '发现新版 · AI 写真创作工作台',
          message: '发现新版 v' + update.version + '（当前 v' + app.getVersion() + '）',
          detail: downloadDescription(update,plan),
          buttons: [plan && !plan.bootstrap && !plan.remaining ? '重组并校验' : '下载更新', '暂不更新'], defaultId: 1, cancelId: 1, noLink: true,
        })
        return approved
      },
      onProgress: (ratio) => { if (!owner.isDestroyed()) owner.setProgressBar(ratio) },
      prepareVolumes: (asset,plan) => new Promise((resolve,reject) => {
        if (owner.isDestroyed()) return resolve(false)
        owner.setProgressBar(2)
        // The signed bridge displays download/assembly progress. It cannot launch the app in this mode.
        const child = spawn(asset,['--stage-only','--cache-dir='+plan.cache,'--max-download='+plan.remaining],
          {cwd:dirname(asset),shell:false,stdio:'ignore'})
        child.once('error',reject)
        child.once('exit',code=>{
          if (code === 0 || code === 2) resolve(code === 0)
          else reject(new Error('分卷准备未完成。已验证的分卷会保留，下次可继续。'))
        })
      }),
      offerRestart: async (update, filename, cached) => {
        if (owner.isDestroyed()) return false
        approved = true
        owner.setProgressBar(-1)
        const {response} = await dialog.showMessageBox(owner,{
          type:'info', title:'新版已验证，尚未切换',
          message:'当前运行 v'+app.getVersion()+' · 可启动 v'+update.version,
          detail:(cached?'已找到验证通过的新版，无需重复下载。\n':'')+
            '重启前会检查本地任务。旧快捷方式仍会打开旧版，请认准窗口标题中的版本号。\n\n'+filename,
          buttons:['启动新版','打开新版位置','稍后再说'],defaultId:2,cancelId:2,noLink:true,
        })
        if (response===1) {
          if (!await fileMatches(filename,update.delivery?.final ?? update)) throw new Error('新版文件已变动，未打开')
          shell.showItemInFolder(filename)
        }
        return response===0 && !owner.isDestroyed()
      },
      prepareRestart: async () => {
        if (owner.isDestroyed()) return false
        const result = await reserveRestart()
        if (result.state !== 'ready' || owner.isDestroyed()) {
          result.release?.()
          if (!owner.isDestroyed()) await dialog.showMessageBox(owner, {
            type: 'info', title: '新版已保存，未重启', message: restartMessage(result.state), buttons: ['知道了'],
          })
          return false
        }
        return result.release
      },
      restart: (executable) => {
        if (owner.isDestroyed()) return false
        app.relaunch({ execPath: executable, args: isAbsolute(profileOverride) ? ['--user-data-dir=' + profileOverride] : [] })
        app.quit()
        return true
      },
    })
    if (outcome === 'cancelled') updateStatus = undefined
  } catch (error) {
    updateStatus = undefined
    if ((approved || error instanceof UpdateCacheError) && !owner.isDestroyed()) {
      await dialog.showMessageBox(owner, { type: 'error', title: '更新未完成',
        message: '新版未启动，当前版本未更改。', detail: error?.message || '请检查网络或可用磁盘空间。' })
    } else {
      console.warn('Desktop startup update check unavailable.', error?.code || error?.name || 'Error')
    }
  } finally {
    if (!owner.isDestroyed()) owner.setProgressBar(-1)
  }
}
