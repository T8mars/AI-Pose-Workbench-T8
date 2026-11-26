import { randomUUID } from 'node:crypto'

export const RESTART_REQUEST = 'desktop:restart-request'
export const RESTART_REPLY = 'desktop:restart-reply'
export const RESTART_RELEASE = 'desktop:restart-release'
const unavailable = () => ({ state: 'unavailable' })

export function restartMessage(state) {
  if (state === 'busy') return '任务正在准备或提交。请等到任务编号保存后再重启。'
  if (state === 'unknown') return '有任务尚未确认回执。请先核对任务编号，再启动新版；不要重新提交。'
  return '暂时无法核实本地任务记录。请返回合成台后再操作。'
}

// Only the owning application frame can answer, and only with an enumerated status.
// No task ID, credentials or record data leave the renderer.
export function createRestartReservation({ ipc, contents, isWorkbenchPage, timeoutMs = 3000 }) {
  let pending
  const onReply = (event, id, status) => {
    if (!pending || id !== pending.id || event.sender !== contents || event.senderFrame !== contents.mainFrame ||
        !isWorkbenchPage(event.senderFrame?.url)) return
    const state = status === 'ready' || status === 'busy' || status === 'unknown' ? status : 'unavailable'
    pending.finish(state)
  }
  ipc.on(RESTART_REPLY, onReply)
  contents.once('destroyed', () => {
    pending?.finish('unavailable')
    ipc.removeListener(RESTART_REPLY, onReply)
  })

  return async function reserve() {
    if (pending || contents.isDestroyed() || !isWorkbenchPage(contents.getURL())) return unavailable()
    const id = randomUUID()
    const release = () => {
      if (!contents.isDestroyed()) { try { contents.send(RESTART_RELEASE, id) } catch { /* Window navigated */ } }
    }
    return new Promise(resolve => {
      const finish = (state) => {
        if (pending?.id !== id) return
        clearTimeout(timer)
        pending = undefined
        if (state !== 'ready') release()
        resolve(state === 'ready' ? { state, release } : { state })
      }
      const timer = setTimeout(() => finish('unavailable'), timeoutMs)
      pending = { id, finish }
      try { contents.send(RESTART_REQUEST, id) } catch { finish('unavailable') }
    })
  }
}
