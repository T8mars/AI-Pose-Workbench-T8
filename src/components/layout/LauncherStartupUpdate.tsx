import { useEffect, useState } from 'react'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { reserveRestart } from '@/lib/restartSafety'

type Phase = 'checking' | 'available' | 'downloading' | 'verifying' | 'ready' |
  'download-failed' | 'install-failed' | 'restarting' | 'portable-only' | 'current' | 'check-failed'
type Info = { phase: Phase; startupId: string; currentVersion: string; version?: string; notes?: string; size?: number; progress?: number }
const states = new Set<Phase>(['available', 'downloading', 'verifying', 'ready', 'download-failed', 'install-failed', 'restarting', 'portable-only'])
const installationKey = 't8.awaited-legacy-install'
const requestInfo = (signal?: AbortSignal) => fetch('/__desktop/update', { cache: 'no-store', signal })

export function LauncherStartupUpdate({ token }: { token: string }) {
  const [info, setInfo] = useState<Info>()
  const [dismissed, setDismissed] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      try {
        const response = await requestInfo(controller.signal)
        if (controller.signal.aborted || !response.ok || !response.headers.get('content-type')?.includes('application/json')) return
        const data: Info = await response.json()
        if (controller.signal.aborted || !data.startupId) return
        setInfo(data)
        try {
          if (sessionStorage.getItem(installationKey) === data.currentVersion) {
            sessionStorage.removeItem(installationKey)
            toast.success(t('已安装新版 v{version}', { version: data.currentVersion }))
          }
        } catch { /* storage is optional */ }
        if (['checking', 'downloading', 'verifying', 'restarting'].includes(data.phase)) timer = setTimeout(() => void poll(), 900)
      } catch { /* The launcher may be restarting. */ }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [token, busy])

  function close() {
    if (!info) return
    setDismissed(info.startupId)
    try { sessionStorage.setItem('t8.dismissed-launcher-update', info.startupId) } catch { /* optional */ }
  }

  const post = (version: string, action: string) => fetch('/__desktop/update', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(6000),
    headers: { 'X-Desktop-Token': token, 'X-T8-Update-Version': version, 'X-T8-Update-Action': action },
  })

  async function download() {
    if (busy || !info?.version) return
    setBusy(true)
    setError(undefined)
    try {
      const response = await post(info.version, 'download')
      if (response.status !== 202) throw new Error()
      setInfo(await response.json())
    } catch { setError(t('更新下载未完成，当前版本未改动。')) }
    finally { setBusy(false) }
  }

  async function install() {
    if (busy || !info?.version) return
    const { version, startupId } = info
    setBusy(true)
    setError(undefined)
    let release: (() => void) | undefined
    let loaded = false
    try {
      const reservation = await reserveRestart(AbortSignal.timeout(50_000))
      release = reservation.release
      if (reservation.snapshot.state !== 'ready' || !release) {
        setError(t('仍有提交未确认，请处理后再安装更新。'))
        return
      }
      try { sessionStorage.setItem(installationKey, version) } catch { /* optional */ }
      // The old listener may close before delivering its response. Only the new
      // listener's installation version and startup identity prove success.
      const receipt = await post(version, 'install').catch(() => undefined)
      if (receipt && receipt.status !== 202) throw new Error()
      const deadline = performance.now() + 43_000
      while (performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 550))
        const data: Info | undefined = await requestInfo(AbortSignal.timeout(1300))
          .then(r => r.ok ? r.json() : undefined).catch(() => undefined)
        if (data?.startupId && data.startupId !== startupId && data.currentVersion === version) {
          loaded = true
          window.location.reload()
          return
        }
        if (data?.phase === 'install-failed') { setInfo(data); break }
      }
      throw new Error()
    } catch {
      setError(t('未能确认新版启动，旧版仍可使用。'))
    } finally {
      if (!loaded) {
        try { sessionStorage.removeItem(installationKey) } catch { /* optional */ }
        release?.()
        setBusy(false)
      }
    }
  }

  if (!info?.version || !states.has(info.phase)) return null
  let hidden = dismissed === info.startupId
  try { hidden ||= sessionStorage.getItem('t8.dismissed-launcher-update') === info.startupId } catch { /* optional */ }
  if (hidden) return null
  const installing = info.phase === 'restarting'
  const pending = busy || installing || ['downloading', 'verifying'].includes(info.phase)
  const ready = ['ready', 'install-failed'].includes(info.phase)
  const portableOnly = info.phase === 'portable-only'
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !pending) close() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('发现新版 v{version}', { version: info.version })}</AlertDialogTitle>
          <AlertDialogDescription>
            {portableOnly ? t('此版本没有浏览器启动器更新包，当前版本未改动。')
              : t('当前 v{version} · 约 {size} MB，确认后才会下载。', { version: info.currentVersion, size: Math.ceil((info.size || 0) / 1048576) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="max-h-56 overflow-auto whitespace-pre-wrap text-sm" aria-label={t('更新日志')}>{info.notes}</div>
        {info.phase === 'downloading' && <p role="status">{t('正在下载更新')} {info.progress ?? 0}%</p>}
        {info.phase === 'verifying' && <p role="status">{t('正在校验并准备安装')}</p>}
        {ready && <p>{t('更新已校验，尚未安装。安装后将在原地址重启。')}</p>}
        {(installing || (busy && ready)) && <p role="status">{t('正在安装并确认新版启动')}</p>}
        {(error || info.phase.endsWith('-failed')) && <p role="alert">{error ?? (info.phase === 'download-failed'
          ? t('更新下载未完成，当前版本未改动。') : t('未能确认新版启动，旧版仍可使用。'))}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>{ready ? t('稍后安装') : t('暂不更新')}</Button>
          {portableOnly ? <Button asChild><a href="https://github.com/T8mars/AI-Pose-Workbench-T8/releases/latest" target="_blank" rel="noopener noreferrer">{t('查看便携版')}</a></Button>
            : <Button disabled={pending} onClick={() => void (ready ? install() : download())}>{ready ? t('安装并重启') : t('下载更新')}</Button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
