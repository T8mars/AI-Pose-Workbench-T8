import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Section } from '@/components/common/FormSection'
import { t } from '@/i18n'
import { isLoopbackEntry, runtimeReceipt, runtimeVersion, type DesktopRuntimeInfo, type RuntimeMode } from '@/lib/runtimeReceipt'

declare global {
  interface Window { desktopDiagnostics?: { status: () => Promise<DesktopRuntimeInfo>; showUpdate?: () => Promise<boolean> } }
}

type Diagnostic = {
  pageVersion?: string
  kind: RuntimeMode
  native?: DesktopRuntimeInfo
  galleryPath?: string
  launcherDist?: string
}

export function RuntimeDiagnosticsPanel() {
  const [info, setInfo] = useState<Diagnostic>()
  const [refresh, setRefresh] = useState(0)
  const [message, setMessage] = useState('')
  const entry = window.location.origin
  useEffect(() => {
    const stop = new AbortController()
    const options: RequestInit = { signal: stop.signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error' }
    const read = async (path: string) => {
      const r = await fetch(path, options)
      return r.ok && r.headers.get('Content-Type')?.includes('application/json') ? await r.json() : undefined
    }
    const get = async () => {
      const [build, native, launcher] = await Promise.all([
        read('/t8-build.json').catch(() => undefined),
        window.desktopDiagnostics?.status().catch(() => undefined),
        !window.desktopDiagnostics && isLoopbackEntry(entry) ? read('/__desktop/runtime').catch(() => undefined) : undefined,
      ])
      if (stop.signal.aborted) return
      setInfo({ pageVersion: runtimeVersion(build?.version), native,
        kind: native ? 'desktop' : launcher?.kind === 'launcher' ? 'launcher' : 'web',
        galleryPath: typeof launcher?.galleryPath === 'string' ? launcher.galleryPath : undefined,
        launcherDist: typeof launcher?.distributionPath === 'string' ? launcher.distributionPath : undefined })
    }
    void get()
    return () => stop.abort()
  }, [entry, refresh])

  const copy = async () => {
    if (!info) return
    try {
      await navigator.clipboard.writeText(runtimeReceipt({
        kind: info.kind, pageVersion: info.pageVersion, nativeVersion: info.native?.version,
        galleryMode: info.native?.galleryMode, entry,
      }))
      setMessage(t('已复制脱敏诊断'))
    } catch { setMessage(t('无法访问剪贴板')) }
  }

  const update = info?.native?.update
  const unknown = t('未报告')
  const modes = {desktop: t('桌面客户端'), launcher: t('本地浏览器启动器'), web: t('浏览器页面')}
  const rows = [
    [t('当前页面版本'), info?.pageVersion],
    [t('当前客户端版本'), runtimeVersion(info?.native?.version)],
    [t('当前运行方式'), info && modes[info.kind]],
    [t('当前入口地址'), entry],
    [t('实际启动程序'), info?.native?.executable],
    [t('当前客户端配置目录'), info?.native?.profile],
    [t('当前前端目录'), info?.launcherDist],
    [t('当前内置图库目录'), info?.native?.galleryPath || info?.galleryPath],
  ]
  return <Section title={t('当前运行诊断')} className="@lg/section:grid-cols-1">
    <div className="space-y-3 rounded-2xl bg-background p-4 text-sm">
      {update && runtimeVersion(update.version) && info?.native && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <strong>{t('当前运行 v{v}',{v:info.native.version})}</strong>
        <span>· {t(update.stage==='ready'?'已验证可启动 v{v}':update.stage==='preparing'?'正在下载并重组 v{v}':'正在准备更新 v{v}',{v:update.version})}</span>
        {update.stage==='ready' && window.desktopDiagnostics?.showUpdate && <Button type="button" variant="outline" size="sm"
          onClick={async()=>{
            const ok = await window.desktopDiagnostics?.showUpdate?.().catch(()=>false)
            setMessage(ok?'':t('新版文件已变动，请重新检查。'))
            setRefresh(v=>v+1)
          }}>{t('打开新版位置')}</Button>}
      </div>}
      <dl className="grid gap-2 sm:grid-cols-2">{rows.map(([label, value]) =>
        <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-all">{value || unknown}</dd></div>)}</dl>
      {info?.pageVersion && info.native?.version && info.pageVersion !== info.native.version &&
        <p role="alert" className="text-destructive">{t('客户端版本 {app} 与页面版本 {page} 不一致。请核对启动文件，不会自动结束任何进程。', { app: info.native.version, page: info.pageVersion })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => { setMessage(''); setRefresh(value => value + 1) }}>{t('刷新诊断')}</Button>
        <Button size="sm" variant="outline" disabled={!info} onClick={() => void copy()}>{t('复制脱敏诊断')}</Button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  </Section>
}
