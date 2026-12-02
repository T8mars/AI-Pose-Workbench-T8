const starter = document.querySelector('#starter')
const sync = document.querySelector('#sync')
const choose = document.querySelector('#choose')
const restore = document.querySelector('#restore')
const status = document.querySelector('#status')
const progress = document.querySelector('progress')
const gallery = window.desktopGallery
let choosing = false
let choiceError = ''

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb.toFixed(1) + ' MB'
}

async function update() {
  const result = await gallery.status()
  if (result.phase === 'ready') {
    location.replace('/studio')
    return
  }
  const downloading = result.phase === 'downloading'
  restore.disabled = starter.disabled = sync.disabled = choose.disabled = downloading || choosing
  progress.hidden = !downloading
  if (result.total > 0) {
    progress.max = result.total
    progress.value = result.received
  } else {
    progress.removeAttribute('value')
  }
  const error = choiceError || result.message || (result.phase === 'corrupt' ? '原图库目录或索引无法读取。可保留原目录，重新选择或同步；也可先用随包图库。' : '')
  status.dataset.error = String(Boolean(error))
  status.textContent = error || (downloading ? result.received > 0
    ? '正在同步，已接收 ' + formatSize(result.received)
    : '正在连接 Github…' : '')
}

async function refresh() {
  try { await update() }
  catch { status.textContent = '无法读取同步状态，请重新打开工作台。' }
}

starter.addEventListener('click', async () => {
  choiceError = ''
  choosing = true
  restore.disabled = starter.disabled = sync.disabled = choose.disabled = true
  try { await gallery.starter(); location.replace('/studio') }
  catch { choiceError = '无法启用随包图库，请稍后重试。'; choosing = false; await refresh() }
})

sync.addEventListener('click', async () => {
  choiceError = ''
  sync.disabled = choose.disabled = true
  await gallery.sync().catch(() => { choiceError = '无法启动同步，请重新打开工作台。' })
  await refresh()
})
choose.addEventListener('click', async () => {
  choiceError = ''
  choosing = restore.disabled = sync.disabled = choose.disabled = true
  choiceError = await gallery.choose().catch(() => '无法打开目录选择器，请重试。')
  choosing = false
  await refresh()
})

restore.addEventListener('click', async () => {
  choosing = true
  choiceError = ''
  await refresh()
  const result = await gallery.importBackup().catch(() => ({ error: '无法打开备份导入，请重试。' }))
  choosing = false
  choiceError = result?.error || ''
  await refresh()
})

void refresh()
setInterval(refresh, 500)
