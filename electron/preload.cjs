const { contextBridge, ipcRenderer } = require('electron')

if (location.pathname === '/setup.html') {
  contextBridge.exposeInMainWorld('desktopGallery', {
    status: () => ipcRenderer.invoke('gallery:status'),
    sync: () => ipcRenderer.invoke('gallery:sync'),
    choose: () => ipcRenderer.invoke('gallery:choose'),
    starter: () => ipcRenderer.invoke('gallery:starter'),
    importBackup: () => ipcRenderer.invoke('gallery-storage:import'),
  })
} else {
  contextBridge.exposeInMainWorld('batchOutput', {
    choose: input => ipcRenderer.invoke('batch-output:choose',input),
    stage: input => ipcRenderer.invoke('batch-output:stage',input),
    publish: handle => ipcRenderer.invoke('batch-output:publish',handle),
    cancel: handle => ipcRenderer.invoke('batch-output:cancel',handle),
    audit: input => ipcRenderer.invoke('batch-output:audit',input),
    catalog: input => ipcRenderer.invoke('batch-output:catalog',input),
    picture: input => ipcRenderer.invoke('batch-output:picture',input),
    reveal: input => ipcRenderer.invoke('batch-output:reveal',input),
  })
  contextBridge.exposeInMainWorld('workbenchHealth', {
    status: () => ipcRenderer.invoke('health:status'),
    takeFresh: () => ipcRenderer.invoke('health:take-fresh'),
    exportReport: () => ipcRenderer.invoke('health:export'),
    httpBytes: () => ipcRenderer.invoke('health:http-bytes'),
    clearHttp: () => ipcRenderer.invoke('health:clear-http'),
    subscribe(callback) {
      const receive = (_event, data) => callback(data)
      ipcRenderer.on('health:sample', receive)
      return () => ipcRenderer.removeListener('health:sample', receive)
    },
  })
  contextBridge.exposeInMainWorld('desktopDiagnostics', {
    status: () => ipcRenderer.invoke('desktop:diagnostics'),
    showUpdate: () => ipcRenderer.invoke('desktop:show-update'),
  })
  contextBridge.exposeInMainWorld('desktopGalleryStorage', {
    status: () => ipcRenderer.invoke('gallery-storage:status'),
    move: () => ipcRenderer.invoke('gallery-storage:move'),
    exportBackup: () => ipcRenderer.invoke('gallery-storage:export'),
    importBackup: () => ipcRenderer.invoke('gallery-storage:import'),
  })
  contextBridge.exposeInMainWorld('desktopRestart', {
    listen(reserve, release) {
      const onRequest = async (_event, id) => {
        if (typeof id !== 'string') return
        let status = 'unavailable'
        try { status = (await reserve(id))?.state || status } catch { /* fail closed */ }
        ipcRenderer.send('desktop:restart-reply', id, status)
      }
      const onRelease = (_event, id) => { if (typeof id === 'string') release(id) }
      ipcRenderer.on('desktop:restart-request', onRequest)
      ipcRenderer.on('desktop:restart-release', onRelease)
      return () => {
        ipcRenderer.removeListener('desktop:restart-request', onRequest)
        ipcRenderer.removeListener('desktop:restart-release', onRelease)
      }
    },
  })
}
