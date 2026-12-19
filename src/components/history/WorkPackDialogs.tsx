import { useLayoutEffect, useState, type ChangeEvent, useRef } from 'react'
import { ArchiveIcon, ImportIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import {
  exportWorkPack, inspectWorkPack, localWorkImage, safeWorkPrompt, workPackCandidates, workPackRestricted, workPackSlotLabel,
  WORK_PACK_MAX_BYTES, WORK_PACK_REF_LIMIT,
} from '@/lib/workPack'
import { outputIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'

const labelError = (failure: unknown) => t(failure instanceof Error ? failure.message : '资料包操作失败。')

// File.arrayBuffer and browser image decoding can finish after a close/reopen.
// Cancel the old operation before starting another or unmounting its owner.
function usePackRead() {
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => active.current?.abort(), [])
  return {
    begin() {
      active.current?.abort()
      active.current = new AbortController()
      return active.current.signal
    },
    cancel() { active.current?.abort() },
  }
}

export function ExportWorkPackButton({ item }: { item: GenerationHistoryItem }) {
  const { privacyMarks, privacyReady, safeMode } = useStudio()
  return !privacyReady || outputIsPrivate(item, privacyMarks) ? null :
    <PublicWorkPackButton key={item.id + ':' + safeMode} item={item} />
}

function PublicWorkPackButton({ item }: { item: GenerationHistoryItem }) {
  const { apiConfig, safeMode } = useStudio()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [includePrompt, setIncludePrompt] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const operation = usePackRead()
  const candidates = workPackCandidates(item)
  const connectionValues = Object.values(apiConfig.providers).flatMap(config => [config.apiKey, config.baseUrl])
  const prompt = includePrompt ? safeWorkPrompt(item.prompt ?? '', connectionValues) : ''
  const restricted = workPackRestricted(item)
  const allowed = localWorkImage(item.imageUrl) && (!restricted || !safeMode)
  async function save() {
    if (busy || !allowed) return
    const signal = operation.begin()
    setBusy(true)
    setError('')
    try {
      const bytes = await exportWorkPack(item, { selected, prompt, connectionValues, safeMode, marks: await readPrivacyMarks(), signal })
      if (signal.aborted) return
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'application/zip' }))
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = 'T8-作品资料包.zip'
      document.body.append(anchor); anchor.click(); anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setOpen(false); toast.success(t('作品资料包已生成。'))
    } catch (failure) { if (!signal.aborted) setError(labelError(failure)) }
    finally { if (!signal.aborted) setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={next => {
    operation.cancel()
    setBusy(false); setOpen(next); setSelected([]); setIncludePrompt(false); setError('')
  }}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline"><ArchiveIcon />{t('导出作品资料包')}</Button></DialogTrigger>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{t('导出作品资料包')}</DialogTitle>
        <DialogDescription>{t('只导出当前成片和你勾选的参考图。不会上传，也不包含连接配置、任务回执、来源链接或本地文件名。')}</DialogDescription>
      </DialogHeader>
      {!allowed && <p role="status">{t(restricted && safeMode ? '安全模式下不能导入或导出标记为敏感的资料包。' : '这张成片不在本机，不能打入资料包。')}</p>}
      <div className="grid gap-2 text-sm">
        {candidates.map((ref, index) => <label key={ref.id} className="flex min-w-0 items-center gap-2">
          <input type="checkbox" checked={selected.includes(ref.id)} disabled={busy || !allowed || !ref.local || (!selected.includes(ref.id) && selected.length >= WORK_PACK_REF_LIMIT)}
            onChange={event => {
              const checked = event.currentTarget.checked
              setSelected(ids => checked ? [...ids, ref.id] : ids.filter(id => id !== ref.id))
            }} />
          {allowed && ref.local && <img src={ref.url} alt="" loading="lazy" className="size-12 shrink-0 rounded bg-muted object-contain" />}
          <span className="min-w-0 break-all">{ref.label}{candidates.some(other => other.id !== ref.id && other.label === ref.label) && ' #' + (index + 1)}
            {!ref.local && ' · ' + t('仅外部链接，不可打包')}</span>
        </label>)}
        {candidates.length > WORK_PACK_REF_LIMIT && <p>{t('每包最多 12 张参考图。')}</p>}
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={busy || !allowed} checked={includePrompt} onChange={event => setIncludePrompt(event.target.checked)} />
          {t('附上已过滤的提示词（可选）')}
        </label>
        {includePrompt && <div className="space-y-1 rounded-lg border p-2">
          <p className="text-muted-foreground">{t('请确认下方预览不含隐私信息。疑似地址、密钥或回执所在的行已排除。')}</p>
          <p className="max-h-32 overflow-auto whitespace-pre-wrap break-all">{prompt || t('没有可导出的提示词。')}</p>
        </div>}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {busy && <p role="status">{t('处理中')}</p>}
      <Button type="button" disabled={!allowed || busy} onClick={() => void save()}>{t('确认下载资料包')}</Button>
    </DialogContent>
  </Dialog>
}

export function ImportWorkPackButton() {
  const { hydrated, safeMode, importWork } = useStudio()
  const [open, setOpen] = useState(false)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const operation = usePackRead()
  const [entry, setEntry] = useState<Awaited<ReturnType<typeof inspectWorkPack>> | null>(null)
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState('')
  const current = useRef(safeMode)
  useLayoutEffect(() => { current.current = safeMode }, [safeMode])
  async function inspect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file || saving) return
    event.target.value = ''
    const signal = operation.begin()
    setReading(true); setEntry(null); setApproved(false); setError('')
    try {
      if (file.size > WORK_PACK_MAX_BYTES) throw new Error('资料包中的文件超过大小限制。')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const preview = await inspectWorkPack(bytes, current.current, undefined, undefined, signal)
      if (!signal.aborted) setEntry(preview)
    } catch (failure) { if (!signal.aborted) setError(labelError(failure)) }
    finally { if (!signal.aborted) setReading(false) }
  }
  async function confirm() {
    if (!entry || !approved || saving || reading || (entry.importedWork.restricted && safeMode)) return
    setSaving(true); setError('')
    try { await importWork(entry); setOpen(false); setEntry(null); toast.success(t('资料包已导入本地历史。')) }
    catch (failure) { setError(labelError(failure)) }
    finally { setSaving(false) }
  }
  return <Dialog open={open} onOpenChange={next => {
    if (saving) return
    operation.cancel()
    setReading(false); setOpen(next); setEntry(null); setApproved(false); setError('')
  }}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!hydrated}><ImportIcon />{t('导入作品资料包')}</Button></DialogTrigger>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!saving}>
      <DialogHeader>
        <DialogTitle>{t('导入作品资料包')}</DialogTitle>
        <DialogDescription>{t('选择本机的 T8 资料包 ZIP，验证后先预览。确认才写入本地历史，不会重新生成或发布。')}</DialogDescription>
      </DialogHeader>
      <Input type="file" accept=".zip,application/zip" aria-label={t('选择资料包 ZIP')} disabled={saving} aria-busy={reading} onChange={event => void inspect(event)} />
      {(reading || saving) && <p role="status">{t('处理中')}</p>}
      {entry?.importedWork.restricted && safeMode && <p role="alert">{t('安全模式下不能导入或导出标记为敏感的资料包。')}</p>}
      {entry && (!entry.importedWork.restricted || !safeMode) && <div className="grid gap-2 text-sm">
        <img src={entry.imageUrl} alt={t('待导入成片')} className="max-h-40 w-full rounded-lg bg-muted object-contain" />
        <p>{t('包含 {n} 张参考图', { n: entry.importedWork.refs.length })}</p>
        {entry.importedWork.refs.length > 0 && <ul className="grid grid-cols-4 gap-2">
          {entry.importedWork.refs.map((ref, i) => <li key={i} className="min-w-0">
            <img src={ref.imageUrl} alt={t(workPackSlotLabel[ref.slot])} className="h-16 w-full rounded bg-muted object-contain" />
            <span className="text-xs">{t(workPackSlotLabel[ref.slot])}</span>
          </li>)}
        </ul>}
        {entry.prompt && <p className="max-h-24 overflow-auto whitespace-pre-wrap break-all text-muted-foreground">{entry.prompt}</p>}
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={saving} checked={approved} onChange={event => setApproved(event.target.checked)} />
          {t('我已检查图片，有权在本机使用，且符合当前安全模式。')}
        </label>
        <Button type="button" disabled={!approved || saving} onClick={() => void confirm()}>{t('确认导入资料包')}</Button>
      </div>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>
}
