import { useEffect, useState } from 'react'
import { PowerIcon } from 'lucide-react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'

export function DesktopServiceButton() {
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stopped, setStopped] = useState(false)

  useEffect(() => {
    if (location.origin !== 'http://127.0.0.1:4173') return
    const controller = new AbortController()
    void fetch('/__desktop/status', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
        const data = await response.json()
        if (data?.desktop === true && typeof data.token === 'string' && /^[a-f0-9]{64}$/.test(data.token)) {
          setToken(data.token)
          if (data.stopping) setStopped(true)
        }
      }).catch(() => { /* Not running under the desktop launcher. */ })
    return () => controller.abort()
  }, [])

  async function stop() {
    if (busy || stopped) return
    setBusy(true)
    try {
      const response = await fetch('/__desktop/shutdown', {
        method: 'POST', headers: { 'X-Desktop-Token': token }, cache: 'no-store', signal: AbortSignal.timeout(8000),
      })
      if (response.status !== 202 || (await response.json())?.stopping !== true) throw new Error()
      setStopped(true)
      setOpen(false)
      toast.success(t('本地服务已终止，重新打开启动器即可恢复。'))
    } catch {
      toast.error(t('无法终止本地服务，请刷新页面后重试，或从系统托盘退出。'))
    } finally { setBusy(false) }
  }

  if (!token) return null
  const label = stopped ? t('服务已停止') : t('终止服务')
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={label} title={label} disabled={stopped}>
          <PowerIcon className="size-3.5" />
          <span className="hidden @3xl/header:inline">{label}</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('终止本地图库服务？')}</AlertDialogTitle>
          <AlertDialogDescription>{t('本地页面将断开。已提交给生成平台的任务不会取消，重新打开启动器后可恢复跟踪。')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t('取消')}</AlertDialogCancel>
          <Button variant="destructive" disabled={busy} onClick={() => void stop()}>{busy ? t('正在终止…') : t('终止服务')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
