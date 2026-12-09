import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { isMarked,recipeIsPrivate } from '@/lib/manualPrivacy'
import { useState } from 'react'
import { FolderOpenIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import {
  DRAFT_NAME_LIMIT, editNamedDrafts, NAMED_DRAFT_LIMIT, NAMED_DRAFTS_KEY, normalizeDraftName, type NamedDraft, type NamedDraftEdit,
} from '@/lib/namedDrafts'
import { PROVIDER_META } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'

type Pending = { action: 'restore' | 'replace' | 'remove'; row: NamedDraft }

export function NamedDraftShelf() {
  const { hydrated,privacyReady,privacyMarks,safeMode,captureCurrentDraft,restoreNamedDraft } = useStudio()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<NamedDraft[]>([])
  const [ready, setReady] = useState(false)
  const [name, setName] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function readRows() {
    const loaded = await idbRead<NamedDraft[]>(NAMED_DRAFTS_KEY) ?? []
    if (!Array.isArray(loaded)) throw new Error('无法读取本地草稿。')
    setRows(loaded)
    setReady(true)
    return loaded
  }
  const describe = (failure: unknown) => t(failure instanceof Error ? failure.message : '配方保存失败，请检查浏览器存储空间')
  async function saveRow(replace?: NamedDraft) {
    const draft = await captureCurrentDraft()
    const edit: NamedDraftEdit = { action: 'save', id: replace?.id ?? crypto.randomUUID(), name: replace?.name ?? name, updatedAt: Date.now(),
      replaceRevision: replace?.revision, draft }
    setRows(await idbUpdate<NamedDraft[]>(NAMED_DRAFTS_KEY, before => editNamedDrafts(before, edit)))
    setName('')
    setPending(null)
    toast.success(t('草稿已保存在本机。'))
  }
  async function commit() {
    if (busy || !ready) return
    setBusy(true)
    setError('')
    try {
      if (!pending) {
        const match = rows.find(row => normalizeDraftName(row.name).toLocaleLowerCase() === normalizeDraftName(name).toLocaleLowerCase())
        if (match) setPending({ action: 'replace', row: match })
        else await saveRow()
      } else if (pending.action === 'replace') {
        await saveRow(pending.row)
      } else if (pending.action === 'remove') {
        setRows(await idbUpdate<NamedDraft[]>(NAMED_DRAFTS_KEY, before => editNamedDrafts(before, {
          action: 'remove', id: pending.row.id, replaceRevision: pending.row.revision,
        })))
        setPending(null)
      } else {
        const latest = (await readRows()).find(row => row.id === pending.row.id)
        if (!latest || latest.revision !== pending.row.revision) throw new Error('此草稿已在其他页面更改，请重新打开后再操作。')
        await restoreNamedDraft(latest)
        setOpen(false)
        toast.success(t('已恢复整套草稿，未提交生成'))
      }
    } catch (failure) {
      setError(describe(failure))
      await readRows().catch(() => {})
    } finally { setBusy(false) }
  }

  const visible=rows.filter(row=>privacyReady && (!safeMode || !isMarked(privacyMarks,'draft',row.id) && !recipeIsPrivate(row.draft.recipe,privacyMarks)))
  const preview = pending && visible.some(row=>row.id===pending.row.id) ? pending.row.draft : undefined
  const model = preview && PROVIDER_META[preview.options.activeProvider]?.models.find(choice => choice.value === preview.options.models[preview.options.activeProvider]?.model)?.label
  const refNames = preview && [preview.recipe.portrait ? t('人像') : '', preview.recipe.costume ? t('服装') : '', preview.recipe.pose ? t('姿势') : '',
    ...(preview.recipe.extraImages?.map(() => t('附加参考')) ?? []), ...Object.values(preview.recipe.workflowImages ?? {}).map(() => t('工作流参考图'))].filter(Boolean)
  return <Dialog open={open} onOpenChange={next => {
    if (busy) return
    setOpen(next)
    if (!next) return
    setReady(false)
    setPending(null)
    setError('')
    setName('')
    void readRows().catch(failure => setError(describe(failure)))
  }}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!hydrated}><FolderOpenIcon />{t('草稿架')}</Button></DialogTrigger>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{t('草稿架')}</DialogTitle>
        <DialogDescription>{t('草稿只保存在本机，不包括 API Key 和连接地址。最多 {n} 份。', { n: NAMED_DRAFT_LIMIT })}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {pending && preview ? <div className="space-y-3 rounded-lg border p-3 text-sm">
        <p className="break-words font-medium">{pending.row.name}</p>
        {pending.action === 'restore' ? <>
          <p>{t('将替换当前参考图、提示词、渠道、模型和生图参数；不会改变密钥或提交生成。')}</p>
          <p className="break-words text-muted-foreground">{preview && t(PROVIDER_META[preview.options.activeProvider]?.name || preview.options.activeProvider)}
            {' · '}{model ?? (preview && preview.options.models[preview.options.activeProvider]?.model)}</p>
          {refNames && refNames.length > 0 && <p className="text-muted-foreground">{refNames.join(' · ')}</p>}
          <p className="line-clamp-3 whitespace-pre-wrap break-all text-xs">{preview?.prompt === null ? t('使用自动提示词') : preview?.prompt || t('空提示词')}</p>
        </> : <p>{pending.action === 'replace' ? t('用当前配方覆盖这份本地草稿？') : t('删除这份本地草稿？当前工作台内容不受影响。')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setPending(null); setError('') }}>{t('取消')}</Button>
          <Button type="button" variant={pending.action === 'remove' ? 'destructive' : 'default'} disabled={busy} onClick={() => void commit()}>
            {t(pending.action === 'restore' ? '确认恢复草稿' : pending.action === 'replace' ? '确认覆盖草稿' : '确认删除草稿')}
          </Button>
        </div>
      </div> : <>
        <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void commit() }}>
          <Input className="min-w-32 flex-1" aria-label={t('草稿名称')} placeholder={t('给当前草稿命名')} maxLength={DRAFT_NAME_LIMIT * 2}
            value={name} onChange={event => setName(event.target.value)} disabled={busy || !ready} />
          <Button type="submit" disabled={busy || !ready || !name.trim()}>{t('保存当前草稿')}</Button>
        </form>
        {ready && !rows.length && <p className="text-sm text-muted-foreground">{t('还没有命名草稿。')}</p>}
        <ul className="space-y-2">
          {visible.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
            <div className="min-w-24 flex-1">
              <p className="truncate font-medium" title={row.name}>{row.name}</p>
              <time className="text-xs text-muted-foreground" dateTime={new Date(row.updatedAt).toISOString()}>{new Date(row.updatedAt).toLocaleString()}</time>
            </div>
            <ManualPrivacyTag kind="draft" id={row.id} inherited={recipeIsPrivate(row.draft.recipe,privacyMarks)} />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ action: 'restore', row })}>{t('预览并恢复')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending({ action: 'replace', row })}>{t('覆盖草稿')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending({ action: 'remove', row })}>{t('删除草稿')}</Button>
          </li>)}
        </ul>
      </>}
    </DialogContent>
  </Dialog>
}
