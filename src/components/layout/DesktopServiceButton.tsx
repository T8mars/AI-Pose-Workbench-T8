import { LauncherStartupUpdate } from './LauncherStartupUpdate'
import { reserveRestart } from '@/lib/restartSafety'
import { useEffect, useState } from 'react'
import { PowerIcon, RotateCwIcon } from 'lucide-react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'

type Action = 'stop' | 'restart'
type Status = { desktop: true; token: string; stopping?: boolean; restarting?: boolean; restartAvailable?: boolean }

async function readStatus(signal: AbortSignal): Promise<Status | undefined> {
  const response = await fetch('/__desktop/status', { cache: 'no-store', signal })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
  const data = await response.json()
  if (data?.desktop === true && typeof data.token === 'string' && /^[a-f0-9]{64}$/.test(data.token)) return data
}

async function waitForReplacement(oldToken: string) {
  const end = Date.now() + 30_000
  do {
    await new Promise((resolve) => setTimeout(resolve, 800))
    const data = await readStatus(AbortSignal.timeout(2000)).catch(() => undefined)
    if (data?.token && data.token !== oldToken && !data.stopping && !data.restarting) return data
  } while (Date.now() < end)
  return undefined
}

export function DesktopServiceButton() {
  const [status, setStatus] = useState<Status>()
  const [action, setAction] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const [stopped, setStopped] = useState(false)

  useEffect(() => {
    if (location.origin !== 'http://127.0.0.1:4173') return
    const controller = new AbortController()
    void readStatus(controller.signal).then((data) => {
      if (data) { setStatus(data); setStopped(Boolean(data.stopping)) }
    }).catch(() => { /* Not running under the desktop launcher. */ })
    return () => controller.abort()
  }, [])

  async function execute() {
    if (!status || !action || busy || stopped) return
    const restarting = action === 'restart'
    setBusy(true)
    let release: (() => void) | undefined
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 3000)
      const reservation = await reserveRestart(controller.signal)
      clearTimeout(timeout)
      if (reservation.snapshot.state !== 'ready') {
        toast.error(t(reservation.snapshot.state === 'busy' ? '正在准备或提交任务，请稍后再操作。'
          : reservation.snapshot.state === 'unknown' ? '有任务回执待确认，请先核对编号再操作。'
          : '无法确认本地任务记录，已取消操作。'))
        return
      }
      release = reservation.release
      // An external launcher restart rotates the token while this tab can stay open.
      let current = await readStatus(AbortSignal.timeout(3500))
      if (!current || current.stopping || (!restarting && current.restarting) || (restarting && !current.restartAvailable)) throw new Error()
      setStatus(current)
      const send = (active: Status) => fetch(restarting ? '/__desktop/restart' : '/__desktop/shutdown', {
        method: 'POST', headers: { 'X-Desktop-Token': active.token }, cache: 'no-store', signal: AbortSignal.timeout(8000),
      }).catch((error: unknown) => { if (!restarting) throw error; return undefined })
      let response = restarting && current.restarting ? undefined : await send(current)
      if (response?.status === 403) {
        const latest = await readStatus(AbortSignal.timeout(3500))
        // Retry only an explicitly rejected command, and only after proving a different active instance.
        if (latest && latest.token !== current.token && !latest.stopping && !latest.restarting &&
          (!restarting || latest.restartAvailable)) {
          current = latest
          setStatus(current)
          response = await send(current)
        }
      }
      if (response && response.status !== 202) throw new Error()
      if (!restarting) {
        if ((await response?.json())?.stopping !== true) throw new Error()
        setStopped(true)
        setAction(undefined)
        toast.success(t('本地服务已终止，重新打开启动器即可恢复。'))
        return
      }
      // The old connection can close before its response is read. A rotated token, not the response, proves the restart.
      const replacement = await waitForReplacement(current.token)
      if (!replacement) {
        toast.error(t('未能确认新服务已启动，请重新打开图库启动器。'))
        return
      }
      setStatus(replacement)
      setStopped(false)
      setAction(undefined)
      toast.success(t('本地服务已重启。'))
    } catch {
      toast.error(restarting ? t('无法重启本地服务，请重新打开图库启动器。')
        : t('无法终止本地服务，请刷新页面后重试，或从系统托盘退出。'))
    } finally { release?.(); setBusy(false) }
  }

  if (!status) return null
  const stopLabel = stopped ? t('服务已停止') : t('终止服务')
  const restartLabel = t('重启服务')
  const restarting = action === 'restart'
  return (
    <>
      <LauncherStartupUpdate token={status.token} />
      <Button variant="outline" size="sm" aria-label={restartLabel} disabled={busy || stopped || !status.restartAvailable}
        title={status.restartAvailable ? restartLabel : t('请先重新打开图库启动器以启用重启按钮。')}
        onClick={() => setAction('restart')}>
        <RotateCwIcon className="size-3.5" />
        <span className="hidden @3xl/header:inline">{restartLabel}</span>
      </Button>
      <Button variant="outline" size="sm" aria-label={stopLabel} title={stopLabel} disabled={busy || stopped} onClick={() => setAction('stop')}>
        <PowerIcon className="size-3.5" />
        <span className="hidden @3xl/header:inline">{stopLabel}</span>
      </Button>
      <AlertDialog open={Boolean(action)} onOpenChange={(open) => { if (!open && !busy) setAction(undefined) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{restarting ? t('重启本地图库服务？') : t('终止本地图库服务？')}</AlertDialogTitle>
            <AlertDialogDescription>{restarting
              ? t('旧服务将停止，启动器会在同一地址启动新服务。当前页面不刷新，已提交给生成平台的任务不会取消。')
              : t('本地页面将断开。已提交给生成平台的任务不会取消，重新打开启动器后可恢复跟踪。')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('取消')}</AlertDialogCancel>
            <Button variant={restarting ? 'default' : 'destructive'} disabled={busy} onClick={() => void execute()}>
              {restarting ? (busy ? t('正在重启…') : restartLabel) : (busy ? t('正在终止…') : t('终止服务'))}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
