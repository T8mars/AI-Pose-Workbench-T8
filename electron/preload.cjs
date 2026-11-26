const { contextBridge, ipcRenderer } = require('electron')

if (location.pathname === '/setup.html') {
  contextBridge.exposeInMainWorld('desktopGallery', {
    status: () => ipcRenderer.invoke('gallery:status'),
    sync: () => ipcRenderer.invoke('gallery:sync'),
    choose: () => ipcRenderer.invoke('gallery:choose'),
  })
}
