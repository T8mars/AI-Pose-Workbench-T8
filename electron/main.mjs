import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join } from 'node:path'
import { createGallery } from './gallery.mjs'
import { createWorkbenchServer } from './server.mjs'
import { runStartupUpdate } from './update.mjs'
import { createRestartReservation, restartMessage } from './restart.mjs'
import { UPDATE_PUBLIC_KEY } from './update-trust.mjs'

const profileOverride = app.commandLine.getSwitchValue('user-data-dir')
if (isAbsolute(profileOverride)) app.setPath('userData', profileOverride)
const port = 4273
const origin = 'http://127.0.0.1:' + port
const token = randomBytes(32).toString('hex')
let window
let server

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.whenReady().then(openWorkbench).catch((error) => {
    dialog.showErrorBox('AI Pose Workbench · T8', error.code === 'EADDRINUSE'
      ? '端口 4273 已被占用。关闭占用端口的程序后再打开工作台。'
      : '工作台启动失败。\n' + error.message)
    app.quit()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => server?.close())
}

async function openWorkbench() {
  const gallery = createGallery(app.getPath('userData'), (url, options) => net.fetch(url, options))
  await gallery.initialize()
  server = createWorkbenchServer({ bundle: app.getAppPath(), gallery, token, port })
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })

  window = new BrowserWindow({
    title: 'AI Pose Workbench · T8',
    width: 1480, height: 1000, minWidth: 820, minHeight: 600,
    backgroundColor: '#f6f6f5', autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: app.getAppPath() + '/electron/preload.cjs',
      nodeIntegration: false, contextIsolation: true, sandbox: true,
    },
  })
  const contents = window.webContents
  const session = contents.session
  session.webRequest.onBeforeSendHeaders({ urls: [origin + '/*', 'ws://127.0.0.1:' + port + '/*'] }, (details, callback) => {
    const headers = details.requestHeaders
    if (details.webContentsId === contents.id) headers['X-T8-Desktop-Session'] = token
    callback({ requestHeaders: headers })
  })

  const pages = new Set(['/', '/studio', '/poses', '/portraits', '/costumes', '/guide', '/history', '/gallery', '/settings', '/setup.html'])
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
  window.once('ready-to-show', () => window.show())
  await window.loadURL(origin + (gallery.mode === 'setup' ? '/setup.html' : '/studio'))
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
    await runStartupUpdate({
      // Electron net.fetch cancels manual redirects; Node fetch exposes Location for the pinned CDN check.
      fetcher: (url, options) => globalThis.fetch(url, options),
      currentVersion: app.getVersion(), publicKey: UPDATE_PUBLIC_KEY, directory: folder,
      confirm: async (update) => {
        approved = await ask({
          type: 'info', title: '发现新版 · AI Pose Workbench T8',
          message: '发现新版 v' + update.version + '（当前 v' + app.getVersion() + '）',
          detail: update.notes + '\n\n大小约 ' + Math.ceil(update.size / 1024 / 1024) + ' MB。下载前需要你确认，旧版文件会保留。',
          buttons: ['下载更新', '暂不更新'], defaultId: 1, cancelId: 1, noLink: true,
        })
        return approved
      },
      onProgress: (ratio) => { if (!owner.isDestroyed()) owner.setProgressBar(ratio) },
      offerRestart: (update, filename) => {
        if (!owner.isDestroyed()) owner.setProgressBar(-1)
        return ask({
          type: 'info', title: '更新已下载', message: 'v' + update.version + ' 已通过验证并保存',
          detail: '重启前会检查本地任务记录。已保存的任务可在新版继续查询，未提交的队列不会自动发送。\n\n' + filename,
          buttons: ['重启到新版', '稍后启动'], defaultId: 1, cancelId: 1, noLink: true,
        })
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
  } catch (error) {
    if (approved && !owner.isDestroyed()) {
      await dialog.showMessageBox(owner, { type: 'error', title: '更新未完成',
        message: '新版未启动，当前版本未更改。', detail: error?.message || '请检查网络或可用磁盘空间。' })
    } else {
      console.warn('Desktop startup update check unavailable.', error?.code || error?.name || 'Error')
    }
  } finally {
    if (!owner.isDestroyed()) owner.setProgressBar(-1)
  }
}
