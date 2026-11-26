import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { createGallery } from './gallery.mjs'
import { createWorkbenchServer } from './server.mjs'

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
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.setPermissionCheckHandler(() => false)

  const pages = new Set(['/', '/studio', '/poses', '/portraits', '/costumes', '/guide', '/history', '/gallery', '/settings', '/setup.html'])
  const isLocal = (url) => {
    if (!URL.canParse(url)) return false
    const target = new URL(url)
    return target.origin === origin && pages.has(target.pathname)
  }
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
  await window.loadURL(origin + (gallery.root ? '/studio' : '/setup.html'))
}
