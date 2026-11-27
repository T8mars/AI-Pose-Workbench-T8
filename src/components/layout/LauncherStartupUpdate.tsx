import { useEffect, useState } from 'react'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

type Phase = 'checking' | 'available' | 'downloading' | 'saved' | 'download-failed' | 'current' | 'check-failed'
type Info = { phase: Phase; startupId: string; currentVersion: string; version?: string; notes?: string; size?: number; progress?: number; path?: string }

export function LauncherStartupUpdate({ token }: { token: string }) {
  const [info, setInfo] = useState<Info>()
  const [dismissed, setDismissed] = useState<string>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    async function poll() {
      try {
        const response = await fetch('/__desktop/update', { cache: 'no-store', signal: controller.signal })
        if (!active || !response.ok || !response.headers.get('content-type')?.includes('application/json')) return
        const data: Info = await response.json()
        if (!active || !data.startupId) return
        setInfo(data)
        if (data.phase === 'checking' || data.phase === 'downloading') timer = setTimeout(() => void poll(), 1000)
      } catch { /* The launcher may be restarting. */ }
    }
    void poll()
    return () => { active = false; controller.abort(); clearTimeout(timer) }
  }, [token, busy])

  function close() {
    if (!info) return
    setDismissed(info.startupId)
    try { sessionStorage.setItem('t8.dismissed-launcher-update', info.startupId) } catch { /* optional */ }
  }

  async function update() {
    if (busy || !info?.version) return
    setBusy(true)
    setError(false)
    try {
      const response = await fetch('/__desktop/update', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(5000),
        headers: { 'X-Desktop-Token': token, 'X-T8-Update-Version': info.version },
      })
      if (response.status !== 202) throw new Error()
      setInfo(await response.json())
    } catch { setError(true) }
    finally { setBusy(false) }
  }

  if (!info || !info.version || !['available', 'downloading', 'saved', 'download-failed'].includes(info.phase)) return null
  let hidden = dismissed === info.startupId
  try { hidden ||= sessionStorage.getItem('t8.dismissed-launcher-update') === info.startupId } catch { /* optional */ }
  if (hidden) return null
  const pending = busy || info.phase === 'downloading'
  const saved = info.phase === 'saved'
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !pending) close() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{saved ? t('更新已下载') : t('发现新版 v{version}', { version: info.version })}</AlertDialogTitle>
          <AlertDialogDescription>
            {saved
              ? t('新版文件已验证。双击下方文件可启动新版；旧图库与浏览器数据不会被替换。')
              : t('当前 v{version} · 约 {size} MB，确认后才会下载。', { version: info.currentVersion, size: Math.ceil((info.size || 0) / 1048576) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {saved
          ? <code className="break-all text-xs">{info.path}</code>
          : <div className="max-h-64 overflow-auto whitespace-pre-wrap text-sm" aria-label={t('更新日志')}>{info.notes}</div>}
        {info.phase === 'downloading' && <p role="status">{t('正在下载更新')} {info.progress ?? 0}%</p>}
        {(error || info.phase === 'download-failed') && <p role="alert">{t('更新下载未完成，当前版本未改动。')}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>{saved ? t('关闭') : t('暂不更新')}</Button>
          {!saved && <Button disabled={pending} onClick={() => void update()}>{t('下载更新')}</Button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
