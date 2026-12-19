import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { isMarked, PRIVACY_MARKS_KEY, recipeIsPrivate, type PrivacyMarks } from '@/lib/manualPrivacy'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { useRef, useState } from 'react'
import { FolderOpenIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { idbRead, idbUpdateMany } from '@/lib/idbStorage'
import {
  DRAFT_NAME_LIMIT, editNamedDrafts, NAMED_DRAFT_LIMIT, NAMED_DRAFTS_KEY, normalizeDraftName, reviewedDraft, sameDraftName,
  type NamedDraft, type NamedDraftEdit,
} from '@/lib/namedDrafts'
import { PROVIDER_META } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'

type Pending = { action: 'restore' | 'replace' | 'remove'; row: NamedDraft }

async function applyDraftEdit(edit: NamedDraftEdit, accessible: (row: NamedDraft, marks: PrivacyMarks) => boolean, observed?: NamedDraft) {
  // A different tab can change a privacy flag without changing a draft revision.
  return idbUpdateMany([NAMED_DRAFTS_KEY, PRIVACY_MARKS_KEY], ([raw, flags]) => {
    const before = raw as NamedDraft[] | undefined
    const target = before?.find(row => row.id === edit.id)
    if (target && !accessible(target, (flags || {}) as PrivacyMarks)) throw new Error(privateError)
    if (observed) reviewedDraft(before, observed)
    const updated = editNamedDrafts(before, edit)
    return { writes: [[NAMED_DRAFTS_KEY, updated]], result: updated }
  })
}

const privateError = '此草稿含安全模式隐藏的素材，未替换当前草稿。'

function saveEdit(name: string, draft: NamedDraft['draft'], replace?: NamedDraft): NamedDraftEdit {
  return { action: 'save', id: replace?.id ?? crypto.randomUUID(), name: replace?.name ?? name,
    updatedAt: Date.now(), replaceRevision: replace?.revision, draft }
}

export function NamedDraftShelf() {
  const { hydrated,privacyReady,privacyMarks,safeMode,captureCurrentDraft,restoreNamedDraft } = useStudio()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<NamedDraft[]>([])
  const [ready, setReady] = useState(false)
  const [name, setName] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const committing = useRef(false)
  const reads = useRef(0)
  const normalized = normalizeDraftName(name)
  const invalidName = !normalized || Array.from(normalized).length > DRAFT_NAME_LIMIT

  async function readRows() {
    const request = ++reads.current
    const loaded = await idbRead<NamedDraft[]>(NAMED_DRAFTS_KEY) ?? []
    if (request !== reads.current) return
    if (!Array.isArray(loaded)) throw new Error('无法读取本地草稿。')
    setRows(loaded)
    setReady(true)
  }
  const describe = (failure: unknown) => t(failure instanceof Error ? failure.message : '配方保存失败，请检查浏览器存储空间')
  const accessible = (row: NamedDraft, marks: PrivacyMarks) => !safeMode ||
    (!isMarked(marks, 'draft', row.id) && !recipeIsPrivate(row.draft.recipe, marks) && !recipeHasRestrictedReference(row.draft.recipe))
  const visible = ready && privacyReady ? rows.filter(row => accessible(row, privacyMarks)) : []

  async function saveRow(replace?: NamedDraft) {
    const draft = await captureCurrentDraft()
    setRows(await applyDraftEdit(saveEdit(name, draft, replace), accessible, replace))
    if (!replace || sameDraftName(name, replace.name)) setName('')
    setPending(null)
    toast.success(t('草稿已保存在本机。'))
  }
  async function commit(confirmed?: Pending) {
    if (committing.current || !ready || !privacyReady || (!confirmed && invalidName)) return
    committing.current = true
    setBusy(true)
    setError('')
    try {
      if (!confirmed) {
        // Submitting the name form is never confirmation of a previous action.
        setPending(null)
        const match = rows.find(row => sameDraftName(row.name, name))
        if (match && !visible.includes(match)) throw new Error(privateError)
        if (match) setPending({ action: 'replace', row: match })
        else await saveRow()
      } else if (!visible.includes(confirmed.row)) {
        throw new Error('此草稿已在其他页面更改，请重新打开后再操作。')
      } else if (confirmed.action === 'replace') {
        await saveRow(confirmed.row)
      } else if (confirmed.action === 'remove') {
        setRows(await applyDraftEdit({ action: 'remove', id: confirmed.row.id, replaceRevision: confirmed.row.revision }, accessible, confirmed.row))
        setPending(null)
      } else {
        const latest = reviewedDraft(await idbRead<NamedDraft[]>(NAMED_DRAFTS_KEY), confirmed.row)
        await restoreNamedDraft(latest)
        setOpen(false)
        toast.success(t('已恢复整套草稿，未提交生成'))
      }
    } catch (failure) {
      setPending(null)
      setError(describe(failure))
      await readRows().catch(() => {})
    } finally { committing.current = false; setBusy(false) }
  }

  function review(action: Pending['action'], row: NamedDraft) {
    setError('')
    setPending({ action, row })
  }
  const preview = pending && visible.includes(pending.row) ? pending.row.draft : undefined
  const provider = preview?.options?.activeProvider
  const choice = provider && preview?.options.models?.[provider]
  const model = provider && (choice?.model === 'custom' ? (typeof choice.customModel === 'string' && choice.customModel.trim()) :
    PROVIDER_META[provider]?.models.find(entry => entry.value === choice?.model)?.label ?? (typeof choice?.model === 'string' && choice.model))
  const refNames = preview && [preview.recipe.portrait ? t('人像') : '', preview.recipe.costume ? t('服装') : '', preview.recipe.pose ? t('姿势') : '',
    ...(preview.recipe.extraImages?.map(() => t('附加参考')) ?? []), ...Object.values(preview.recipe.workflowImages ?? {}).map(() => t('工作流参考图'))].filter(Boolean)
  return <Dialog open={open} onOpenChange={next => {
    if (committing.current) return
    setOpen(next)
    if (!next) { reads.current++; return }
    setReady(false)
    setPending(null)
    setError('')
    setName('')
    void readRows().catch(failure => setError(describe(failure)))
  }}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!hydrated || !privacyReady}><FolderOpenIcon />{t('草稿架')}</Button></DialogTrigger>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{t('草稿架')}</DialogTitle>
        <DialogDescription>{t('草稿只保存在本机，不包括 API Key 和连接地址。最多 {n} 份。', { n: NAMED_DRAFT_LIMIT })}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {pending && preview ? <div className="space-y-3 rounded-lg border p-3 text-sm">
        <p className="break-all font-medium">{pending.row.name}</p>
        <p>{pending.action === 'restore' ? t('将替换当前参考图、提示词、渠道、模型和生图参数；不会改变密钥或提交生成。')
          : pending.action === 'replace' ? t('用当前配方覆盖这份本地草稿？') : t('删除这份本地草稿？当前工作台内容不受影响。')}</p>
        <p className="break-all text-muted-foreground">{provider && t(PROVIDER_META[provider]?.name || provider)}
          {' · '}{model || t('请选择或填写有效的模型名称')}</p>
        {refNames && refNames.length > 0 && <p className="text-muted-foreground">{refNames.join(' · ')}</p>}
        <p tabIndex={0} className="max-h-36 overflow-y-auto whitespace-pre-wrap break-all text-xs">{preview.prompt === null ? t('使用自动提示词') : typeof preview.prompt === 'string' && preview.prompt || t('空提示词')}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setPending(null); setError('') }}>{t('取消')}</Button>
          <Button type="button" variant={pending.action === 'remove' ? 'destructive' : 'default'} disabled={busy} onClick={() => void commit(pending)}>
            {t(pending.action === 'restore' ? '确认恢复草稿' : pending.action === 'replace' ? '确认覆盖草稿' : '确认删除草稿')}
          </Button>
        </div>
      </div> : <>
        <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void commit() }}>
          <Input className="min-w-32 flex-1" aria-label={t('草稿名称')} placeholder={t('给当前草稿命名')} maxLength={DRAFT_NAME_LIMIT * 2}
            aria-invalid={Boolean(name) && invalidName} value={name} onChange={event => { setName(event.target.value); setError('') }} disabled={busy || !ready} />
          <Button type="submit" disabled={busy || !ready || !privacyReady || invalidName}>{t('保存当前草稿')}</Button>
          {name && invalidName && <p role="alert" className="w-full text-xs text-destructive">{t('草稿名称须为 1–40 个字符。')}</p>}
        </form>
        {ready && !visible.length && <p className="text-sm text-muted-foreground">{t(!rows.length ? '还没有命名草稿。' : '安全模式可能隐藏部分素材。可在页头查看当前设置。')}</p>}
        <ul className="space-y-2">
          {visible.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
            <div className="min-w-24 flex-1">
              <p className="truncate font-medium" title={row.name}>{row.name}</p>
              {Number.isFinite(new Date(row.updatedAt).getTime()) &&
                <time className="text-xs text-muted-foreground" dateTime={new Date(row.updatedAt).toISOString()}>{new Date(row.updatedAt).toLocaleString()}</time>}
            </div>
            <ManualPrivacyTag kind="draft" id={row.id} inherited={recipeIsPrivate(row.draft.recipe,privacyMarks)} />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => review('restore', row)}>{t('预览并恢复')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => review('replace', row)}>{t('覆盖草稿')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => review('remove', row)}>{t('删除草稿')}</Button>
          </li>)}
        </ul>
      </>}
    </DialogContent>
  </Dialog>
}
