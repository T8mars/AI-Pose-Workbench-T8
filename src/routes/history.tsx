import { TrialResultReview } from '@/components/studio/ComfyTrialPanel'
import { ExportWorkPackButton, ImportWorkPackButton } from '@/components/history/WorkPackDialogs'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { ArrowUpRightIcon, Columns2Icon, DownloadIcon, HistoryIcon, ScanSearchIcon, SearchIcon, SendIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { RetainHistoryButton } from '@/components/common/RetainHistoryButton'
import { HISTORY_LIMIT } from '@/lib/historyRetention'
import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { outputIsPrivate,isMarked } from '@/lib/manualPrivacy'
import { historyMediaStatus } from '@/lib/generationPrivacy'
import { LocalInpaintButton } from '@/components/studio/LocalInpaintButton'
import { EditBranchButton } from '@/components/studio/EditBranchButton'
import { GalleryPublishButton } from '@/components/common/GalleryPublishButton'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { ReferenceComparisonDialog } from '@/components/common/ReferenceComparisonDialog'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { toast } from '@/lib/notifications'
import { uploadedReferences } from '@/lib/recipeImages'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'
import { t } from '@/i18n'
import { ProjectShelfDialogs,type ShelfRequest } from '@/components/history/ProjectShelfDialogs'

export const Route = createFileRoute('/history')({
  validateSearch: (search: Record<string, unknown>): { focus?: string } => ({ focus: typeof search.focus === 'string' && search.focus.length <= 160 ? search.focus : undefined }),
  staticData: { title: '历史记录' },
  component: HistoryPage,
})

type Destination = 'portrait' | 'costume' | 'pose' | 'extra'
const LABELS = { portrait: '人像', costume: '服装', pose: '姿势', extra: '附加参考' } as const

function HistoryPage() {
  const { history: allHistory, hydrated, safeMode,privacyMarks,privacyReady, removeHistoryItem, setCustomPrompt } = useStudio()
  const navigate = useNavigate()
  const history = !privacyReady ? [] : safeMode ? allHistory.filter(item => historyMediaStatus(item) !== 'restricted') : allHistory
  const [query, setQuery] = useState('')
  const [retainedOnly, setRetainedOnly] = useState(false)
  const [shelf,setShelf]=useState<ShelfRequest|null>(null)
  const { focus } = Route.useSearch()
  const [details, setDetails] = useState<string | null | undefined>(undefined)
  const [comparing, setComparing] = useState<GenerationHistoryItem | null>(null)
  const [outputIds, setOutputIds] = useState<string[]>([])
  const [openOutputPair, setOpenOutputPair] = useState<string[] | null>(null)
  const availableOutputIds = outputIds.filter(id => history.some(item => item.id === id))
  const outputPair = availableOutputIds.map(id => history.find(item => item.id === id)!)
  function toggleOutput(id: string) {
    setOpenOutputPair(null)
    if (availableOutputIds.includes(id)) setOutputIds(availableOutputIds.filter(current => current !== id))
    else if (availableOutputIds.length < 2) setOutputIds([...availableOutputIds, id])
    else toast.info(t('最多对比两张，请先移除一张。'))
  }
  const selected = history.find((item) => item.id === (details === undefined ? focus : details))
  const visibleComparison = comparing && history.some(item => item.id === comparing.id) ? comparing : null
  const term = query.trim().toLowerCase()
  const visible = history.filter((item) => (!retainedOnly || item.retained) && `${item.recipeSummary} ${item.model} ${item.prompt}`.toLowerCase().includes(term))

  return (
    <>
      <PageHeader title={t('历史记录')} actions={<>
        <Button variant="outline" size="sm" asChild><Link to="/studio"><ArrowUpRightIcon />{t('AI 合成台')}</Link></Button>
        <ImportWorkPackButton />
        <Button variant="outline" size="sm" disabled={!hydrated||!privacyReady} onClick={()=>setShelf({mode:'shelf'})}>{t('项目成片架')}</Button>
        <Button variant="ghost" size="sm" disabled={!hydrated||!privacyReady} onClick={()=>setShelf({mode:'clean'})}>{t('存储与清理预览')}</Button>
      </>} />
      {shelf&&<ProjectShelfDialogs key={shelf.mode} request={shelf} onClose={()=>setShelf(null)} />}
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 sm:max-w-md">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('搜索历史记录')}
            placeholder={t('搜索模型、配方或提示词')} className="pl-9" />
        </div>
        <Button type="button" variant={retainedOnly ? 'secondary' : 'outline'} aria-pressed={retainedOnly} onClick={() => setRetainedOnly(value => !value)}>{t('只看已保留')}</Button>
        <span className="text-sm text-muted-foreground tabular-nums">{t('生成记录 ({n})', { n: visible.length })}</span>
      </div>
      {outputPair.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2" aria-label={t('成片对比选择')}>
        <span className="text-sm">{t('已选成片 {n}/2', { n: outputPair.length })}</span>
        {outputPair.map((item, i) => <Button key={item.id} size="sm" variant="secondary" onClick={() => toggleOutput(item.id)}
          className="max-w-44 justify-start truncate" aria-label={t('移除对比成片：{name}', { name: item.recipeSummary })}>
          {i ? 'B' : 'A'} · {item.recipeSummary} ×
        </Button>)}
        <Button size="sm" disabled={outputPair.length !== 2} onClick={() => setOpenOutputPair(availableOutputIds)}><Columns2Icon />{t('对比两张成片')}</Button>
        <Button size="sm" variant="ghost" onClick={() => setOutputIds([])}>{t('清空对比选择')}</Button>
      </div>}
      {history.length >= HISTORY_LIMIT - 8 && <p className="my-2 text-xs text-muted-foreground">{t('历史最多 80 张。达到上限后，最旧的未保留记录会被清理。')}</p>}
      {!hydrated || !privacyReady ? <p role="status" className="text-muted-foreground">{t('正在读取历史记录…')}</p>
        : visible.length === 0 ? <EmptyState icon={HistoryIcon} title={term ? t('没有匹配的历史记录') : t('暂无生成记录')} />
          : <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {visible.map((item) => (
              <li key={item.id} className="min-w-0 overflow-hidden rounded-lg border bg-background">
                <button type="button" aria-label={t('查看生成记录：{name}', { name: item.recipeSummary })}
                  className="block aspect-[4/5] w-full cursor-zoom-in bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setDetails(item.id)}>
                  <img src={item.imageUrl} alt={item.recipeSummary} loading="lazy" className="size-full object-contain" />
                </button>
                <div className="space-y-1.5 p-2.5">
                  <p className="truncate text-sm font-medium" title={item.recipeSummary}>{item.recipeSummary}</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                    <span className="max-w-full truncate font-mono" title={item.model}>{item.model}</span>
                    {historyMediaStatus(item) === 'unclassified' && <span>{t('未标记')}</span>}
                    <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString()}</time>
                  </div>
                  {item.snapshot?.recipe.editBranch && <div className="text-xs text-muted-foreground">
                    {t('编辑分支')} · {history.some(entry => entry.id === item.snapshot?.recipe.editBranch?.parentId)
                      ? <button type="button" className="underline" onClick={() => setDetails(item.snapshot!.recipe.editBranch!.parentId)}>{t('查看原成片')}</button>
                      : t('原成片不在当前可见历史中')}
                  </div>}
                  <ManualPrivacyTag kind="result" id={item.id} inherited={outputIsPrivate(item,privacyMarks) && !isMarked(privacyMarks,'result',item.id)} />
                  <div className="flex flex-wrap items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => setDetails(item.id)}><SendIcon />{t('发送')}</Button>
                    <RetainHistoryButton item={item} />
                    <Button variant="outline" size="sm" onClick={()=>setShelf({mode:'add',historyId:item.id})}>{t('加入项目')}</Button>
                    <GalleryPublishButton item={item} />
                    <EditBranchButton item={item} compact />
                    <LocalInpaintButton item={item} compact />
                    <Button variant={availableOutputIds.includes(item.id) ? 'secondary' : 'ghost'} size="icon-sm" aria-label={t('加入成片对比')}
                      title={t('加入成片对比')} aria-pressed={availableOutputIds.includes(item.id)} onClick={() => toggleOutput(item.id)}><Columns2Icon /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t('对比参考')} title={t('对比参考')} onClick={() => setComparing(item)}><ScanSearchIcon /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t('删除此记录')} title={t('删除此记录')} onClick={() => {
                      if (window.confirm(t('确定删除这条生成记录？'))) removeHistoryItem(item.id)
                    }}><Trash2Icon /></Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>}
      {selected && <HistoryDetails key={selected.id} item={selected} close={() => setDetails(null)} reuse={() => {
        void readPrivacyMarks().then(marks => {
          if (outputIsPrivate(selected,marks)) return
          setCustomPrompt(selected.prompt)
          toast.success(t('已恢复该图提示词'))
          void navigate({ to: '/studio' })
        }).catch(() => toast.error(t('无法核验本地隐私标签；没有提交。')))
      }} />}
      <ReferenceComparisonDialog result={visibleComparison} open={Boolean(visibleComparison)} onOpenChange={(open) => { if (!open) setComparing(null) }} />
      {outputPair.length === 2 && <ReferenceComparisonDialog result={outputPair[0]} comparisonTarget={outputPair[1]}
        open={openOutputPair?.length === 2 && availableOutputIds.every((id, i) => id === openOutputPair[i])} onOpenChange={open => { if (!open) setOpenOutputPair(null) }} />}
    </>
  )
}

function HistoryDetails({ item, close, reuse }: { item: GenerationHistoryItem; close: () => void; reuse: () => void }) {
  const { setPortrait, setCostume, setPose, addExtraImage, setPrivacyMark, recipe, restoreHistoryDraft, canUndoHistoryDraft, undoHistoryDraft } = useStudio()
  const navigate = useNavigate()
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const snapshotProvider = item.snapshot?.settings?.activeProvider
  const canRestore = Boolean(item.snapshot?.recipe && (snapshotProvider === 'seedance' || snapshotProvider === 'runninghub-cn' || snapshotProvider === 'runninghub-global'))

  async function restore() {
    setRestoring(true)
    setFeedback(null)
    try {
      await restoreHistoryDraft(item)
      close()
      toast.success(t('已恢复整套草稿，未提交生成'))
      await navigate({ to: '/studio' })
    } catch (error) {
      setFeedback({ error: true, message: t(error instanceof Error ? error.message : '配方保存失败，请检查浏览器存储空间') })
    } finally { setRestoring(false) }
  }
  async function undo() {
    if (!window.confirm(t('撤销将恢复之前的草稿。当前草稿的改动将被替换，是否继续？'))) return
    try { await undoHistoryDraft(); toast.success(t('已撤销配方恢复')) }
    catch (error) { setFeedback({ error: true, message: t(error instanceof Error ? error.message : '配方保存失败，请检查浏览器存储空间') }) }
  }
  const [selectedId, setSelectedId] = useState('result')
  const [destination, setDestination] = useState<Destination>('extra')
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null)
  const images = [{ id: 'result', label: t('生成结果'), url: item.imageUrl }, ...comparisonReferences(item)]
  const selected = images.find((image) => image.id === selectedId) ?? images[0]
  const destinations = Object.keys(LABELS) as Destination[]

  async function send() {
    if (sending) return
    setSending(true)
    setFeedback(null)
    try {
      const privateLocal=outputIsPrivate(item,await readPrivacyMarks())
      const response = await fetch(selected.url,privateLocal?{redirect:'error',credentials:'omit'}:undefined)
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      const mime = await rasterImageMime(blob)
      if (!mime) throw new Error()
      const raster = blob.slice(0, blob.size, mime)
      const dataUrl = selected.url.startsWith('data:image/') ? selected.url : await blobToDataUrl(raster)
      const name = selected.id === 'result' ? item.recipeSummary || selected.label : selected.label
      if (destination === 'extra') {
        const id=crypto.randomUUID()
        if (privateLocal) await setPrivacyMark('asset',id,true)
        addExtraImage({ name, url: dataUrl,id })
      }
      else {
        const bitmap = await createImageBitmap(raster)
        try {
          const references = uploadedReferences(name, dataUrl, bitmap.width, bitmap.height, blob.size)
          if (privateLocal) await setPrivacyMark('asset',references[destination].id,true)
          if (destination === 'portrait') setPortrait(references.portrait)
          else if (destination === 'costume') setCostume(references.costume)
          else setPose(references.pose)
        } finally { bitmap.close() }
      }
      setFeedback({ message: t('已发送到工作台：{slot}', { slot: t(LABELS[destination]) }) })
    } catch { setFeedback({ error: true, message: t('无法读取这张历史图片，请检查原图是否仍可访问。') }) }
    finally { setSending(false) }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !sending && !restoring) close() }}>
    <DialogContent className="max-h-[90dvh] w-[95vw] overflow-y-auto sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle className="wrap-anywhere pr-6">{t('生成记录详情')}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{item.recipeSummary} · {item.model}</DialogDescription>
      </DialogHeader>
      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <ZoomViewport imageUrl={selected.url} alt={selected.label} className="h-[36dvh] min-h-40 md:h-[52dvh]" />
        <div className="min-w-0 space-y-3">
          <div role="group" aria-label={t('本次生成的图片')} className="flex gap-2 overflow-x-auto pb-1">
            {images.map((image) => (
              <button key={image.id} type="button" aria-pressed={image.id === selected.id} title={image.label} disabled={sending}
                onClick={() => {
                  setFeedback(null)
                  setSelectedId(image.id)
                  setDestination(destinations.includes(image.id as Destination) ? image.id as Destination : 'extra')
                }}
                className={`w-20 shrink-0 rounded-lg border p-1 text-left ${image.id === selected.id ? 'border-foreground bg-muted' : 'hover:bg-muted'}`}>
                <img src={image.url} alt="" className="aspect-square w-full rounded bg-muted object-contain" />
                <span className="mt-1 block truncate text-[11px]">{image.label}</span>
              </button>
            ))}
          </div>
          {item.importedWork && <p className="text-xs text-muted-foreground">{t('只显示资料包内的参考图，不含原生成任务。')}</p>}
          {!item.snapshot && !item.importedWork && <p className="text-xs text-muted-foreground">{t('这条旧记录没有生成快照，无法确定当时的参考图。')}</p>}
          <label className="block text-sm font-medium">{t('放入位置')}
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2" value={destination} disabled={sending}
              onChange={(e) => { setFeedback(null); setDestination(e.target.value as Destination) }}>
              {destinations.map((slot) => <option key={slot} value={slot}>
                {slot !== 'extra' && recipe[slot] ? t('替换{slot}', { slot: t(LABELS[slot]) }) : t(LABELS[slot])}
              </option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={sending} onClick={() => void send()}><SendIcon />{sending ? t('正在保存…') : t('发送到工作台')}</Button>
            {selected.id === 'result' && <GalleryPublishButton item={item} />}
            <ExportWorkPackButton item={item} />
            <Button variant="outline" size="icon" title={t('下载图片')} aria-label={t('下载图片')} asChild>
              <a href={selected.url} download={`reference-${selected.id.replace(/[^a-z0-9-]/gi, '-')}.${selected.url.match(/^data:image\/(\w+)/)?.[1] || 'png'}`}><DownloadIcon /></a>
            </Button>
          </div>
          {canRestore && (confirmRestore ? <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p className="font-medium">{t('恢复整套草稿预览')}</p>
            <p>{t('将替换当前参考图、提示词、渠道、模型和生图参数；不会改变密钥或提交生成。')}</p>
            <p className="break-all">{snapshotProvider} · {snapshotProvider && item.snapshot?.models?.[snapshotProvider]?.model}</p>
            <ul className="list-inside list-disc">{images.slice(1).map(image => <li key={image.id}>{image.label}</li>)}</ul>
            <p className="line-clamp-3 whitespace-pre-wrap break-all">{item.snapshot?.prompt || t('空提示词')}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={restoring} onClick={() => void restore()}>{t('确认恢复整套草稿')}</Button>
              <Button type="button" variant="outline" disabled={restoring} onClick={() => setConfirmRestore(false)}>{t('取消')}</Button>
            </div>
          </div> : <Button type="button" variant="outline" disabled={sending} onClick={() => setConfirmRestore(true)}>{t('恢复整套草稿')}</Button>)}
          {canUndoHistoryDraft && <Button type="button" variant="ghost" disabled={restoring} onClick={() => void undo()}>{t('撤销配方恢复')}</Button>}
          <p role={feedback?.error ? 'alert' : 'status'} className={`min-h-4 wrap-anywhere text-xs ${feedback?.error ? 'text-destructive' : 'text-muted-foreground'}`}>
            {feedback?.message}
          </p>
          {item.prompt && <details className="text-sm">
            <summary className="cursor-pointer">{t('提示词')}</summary>
            <p className="my-2 max-h-36 overflow-auto whitespace-pre-wrap wrap-anywhere text-xs">{item.prompt}</p>
            {item.snapshot?.comfyTrial && <TrialResultReview trialId={item.snapshot.comfyTrial.id} offerCompare={false} />}
            {!item.privateLocal && <Button variant="outline" size="sm" onClick={reuse}>{t('复用词')}</Button>}
          </details>}
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
