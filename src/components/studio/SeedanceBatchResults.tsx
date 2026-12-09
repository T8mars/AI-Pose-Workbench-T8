import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { jobIsPrivate,outputIsPrivate,recipeIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { batchArchiveSelection, buildBatchArchive } from '@/lib/batchArchive'
import { Link } from '@tanstack/react-router'
import { batchFailureGuidance, runningHubRejectionHint } from '@/lib/generationFailure'
import { useEffect, useState } from 'react'
import { CircleAlertIcon, DownloadIcon, LoaderCircleIcon, RotateCcwIcon, ScanSearchIcon, Trash2Icon } from 'lucide-react'
import { RetainHistoryButton } from '@/components/common/RetainHistoryButton'
import { LocalInpaintButton } from '@/components/studio/LocalInpaintButton'
import { EditBranchButton } from '@/components/studio/EditBranchButton'
import { GalleryPublishButton } from '@/components/common/GalleryPublishButton'
import { Section } from '@/components/common/FormSection'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import type { useSeedanceBatch } from '@/store/useSeedanceBatch'
import type { GenerationHistoryItem } from '@/types/gallery'
import { batchProvider, isRunningHubCapacityHold, serialHead, type SeedanceBatch } from '@/lib/seedanceBatch'
import { requestReferencePlan } from '@/lib/requestReferences'
import { RequestReferenceList } from '@/components/studio/RequestReferenceList'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { useStudio } from '@/store/studioStore'
import { PROVIDER_META } from '@/services/aiGenerator'

const STATUS = {
  queued: '未提交', preparing: '正在准备参考图', submitting: '提交中', running: '已接单 · 生成中…', attention: '待恢复查询',
  unknown: '待确认任务', done: '已完成', failed: '生成失败',
} as const

export function SeedanceBatchResults({ state, history, zoom, compare, targetBatch, targetItem }: {
  targetBatch?: string
  targetItem?: string
  state: ReturnType<typeof useSeedanceBatch>
  history: GenerationHistoryItem[]
  zoom: (url: string) => void
  compare: (item: GenerationHistoryItem) => void
}) {
  const { privacyMarks,privacyReady,safeMode }=useStudio()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checked, setChecked] = useState(() => new Set<string>())
  const [authorizing, setAuthorizing] = useState(false)
  const { batches, busy, paused, submissionPaused, drive, error, setSubmissionPaused } = state
  useEffect(() => { if (targetBatch) setSelectedId(targetBatch) }, [targetBatch])
  const batch = batches.find((entry) => entry.id === selectedId) ?? batches.at(-1)
  const items = batches.flatMap((entry) => entry.items)
  const active = items.filter((item) => item.status === 'running' || item.status === 'preparing' || item.status === 'submitting').length
  const queued = items.filter((item) => item.status === 'queued').length
  const selected = privacyReady ? batches.flatMap(row=>row.items.filter(item=>item.status==='queued' && checked.has(item.id)
    && !jobIsPrivate(item.id,(item.variant?.snapshot??row.snapshot).recipe,privacyMarks)).map(item=>item.id)) : []
  const hasKnown = items.some((item) => item.status === 'running' || item.status === 'attention')
  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {t('运行 {active} · 待提交 {queued}', { active, queued })}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {(queued > 0 || active > 0 || submissionPaused) && <Button size="sm" variant="outline" onClick={() => void setSubmissionPaused(!submissionPaused)}>
              {t(submissionPaused ? '允许新提交' : '暂停新提交')}
            </Button>}
            {(paused || !busy) && hasKnown && <Button size="sm" variant="outline" onClick={() => void drive({ manual: true })}>{t('恢复跟踪')}</Button>}
          </div>
        </div>
        {submissionPaused && <p role="status" className="text-xs text-muted-foreground">{t('新提交已暂停；已发送的任务继续跟踪。恢复后不会自动发送暂存项。')}</p>}
        {queued > 0 && <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!selected.length || submissionPaused || authorizing} onClick={async () => {
            setAuthorizing(true)
            try { await drive({ submit: selected }) } finally { setAuthorizing(false) }
          }}>{t('只提交选中的 {n} 项', { n: selected.length })}</Button>
          <span className="text-xs text-muted-foreground">{t('未选 {n} 项，本次不提交。', { n: queued - selected.length })}</span>
        </div>}
        {batches.length > 1 && <div role="group" aria-label={t('生成批次')} className="flex min-w-0 gap-1.5 overflow-x-auto pb-1">
          {[...batches].reverse().map((entry, index) => {
            const completed = entry.items.filter((item) => item.status === 'done').length
            const failed = entry.items.some((item) => item.status === 'failed' || item.status === 'unknown' || item.status === 'attention')
            return <Button key={entry.id} size="sm" variant={entry.id === batch?.id ? 'default' : 'outline'} aria-pressed={entry.id === batch?.id}
              title={!safeMode || !entry.items.some(item=>jobIsPrivate(item.id,(item.variant?.snapshot??entry.snapshot).recipe,privacyMarks)) ? entry.snapshot.prompt : undefined} onClick={() => setSelectedId(entry.id)}>
              {failed && <CircleAlertIcon className="size-3.5" />}
              {t('批次 {n}', { n: batches.length - index })} <span className="tabular-nums">{completed}/{entry.items.length}</span>
            </Button>
          })}
        </div>}
      </div>
      {error && <p role="alert" className="break-words text-xs text-destructive">{t(error)}</p>}
      {batch && <BatchResultGrid key={batch.id} batch={batch} targetItem={targetItem} state={state} history={history} zoom={zoom} compare={compare}
        checked={checked} toggle={(id) => setChecked((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })} />}
    </>
  )
}

function BatchResultGrid({ state, batch, history, zoom, compare, targetItem, checked, toggle }: Parameters<typeof SeedanceBatchResults>[0] & {
  batch: SeedanceBatch; checked: ReadonlySet<string>; toggle: (id: string) => void
}) {
  const { safeMode,privacyMarks,privacyReady } = useStudio()
  const [recovery, setRecovery] = useState<{ itemId: string; taskId: string } | null>(null)
  const [packing, setPacking] = useState<'all' | 'retained' | null>(null)
  const { busy, paused, drive, progress, submissionPaused } = state
  const provider = batchProvider(batch)
  const model = batch.snapshot.models[provider]?.model
  const modelLabel = PROVIDER_META[provider].models.find(entry => entry.value === model)?.label || model || '—'
  const complete = batch.items.filter((item) => item.status === 'done').length
  const results = batch.items.map(item => {
    const recipe=(item.variant?.snapshot??batch.snapshot).recipe
    const entry=history.find(row=>row.id===item.resultId)
    return !privacyReady || (safeMode && (recipeHasRestrictedReference(recipe) || jobIsPrivate(item.id,recipe,privacyMarks)
      || entry && outputIsPrivate(entry,privacyMarks))) ? undefined : entry
  })
  const resultCount = batchArchiveSelection(results,false,privacyMarks).length
  const retainedCount = batchArchiveSelection(results,true,privacyMarks).length
  const head = batch.serial ? serialHead(batch) : undefined
  const hasQueuedRounds = batch.serial && batch.items.some(item => item.status === 'queued' || item.status === 'preparing')
  useEffect(() => {
    if (targetItem) document.getElementById('studio-task-' + targetItem)?.scrollIntoView({ block: 'nearest' })
  }, [targetItem, batch.id])
  const extension = (url: string) => url.match(/^data:image\/(\w+)/)?.[1] || 'png'
  const downloadBatch = async (selection: 'all' | 'retained') => {
    if (packing) return
    setPacking(selection)
    try {
      const marks=await readPrivacyMarks()
      const zip = await buildBatchArchive(batchArchiveSelection(results, selection === 'retained',marks),undefined,marks)
      const blob = new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `zzai-${batch.createdAt}${selection === 'retained' ? '-retained' : ''}.zip`
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch {
      toast.error(selection === 'retained' ? t('保留图下载失败') : t('整批下载失败'))
    } finally { setPacking(null) }
  }
  return (
    <Section title={t('生成结果')} className="@lg/section:grid-cols-1"
      actions={<div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">{t(PROVIDER_META[batchProvider(batch)].name)}</span>
        <span role="status" className="text-xs tabular-nums text-muted-foreground">{t('已完成 {done}/{total}', { done: complete, total: batch.items.length })}</span>
        {resultCount > 1 && <Button type="button" variant="outline" size="sm" disabled={Boolean(packing)} onClick={() => void downloadBatch('all')}>
          {packing === 'all' ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />}{t('下载整批')}
        </Button>}
        {retainedCount > 0 && <Button type="button" variant="outline" size="sm" disabled={Boolean(packing)} onClick={() => void downloadBatch('retained')}>
          {packing === 'retained' ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />}{t('下载本批保留图（{n}）', { n: retainedCount })}
        </Button>}
      </div>}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="max-w-full truncate font-mono text-xs text-muted-foreground" title={model || modelLabel}>{modelLabel}</span>
        <time className="text-xs text-muted-foreground tabular-nums" dateTime={new Date(batch.createdAt).toISOString()}>{new Date(batch.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      </div>
      {batch.serial && <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2 text-xs">
        <span className="font-medium">{t('循环生成（单并发）')}</span>
        <span className="text-muted-foreground">{t(head && ['failed', 'unknown', 'attention'].includes(head.status)
          ? '循环已暂停；先处理当前轮，不会自动重试或跳过。'
          : '上一张出图并保存后，才发送下一轮。')}</span>
        {head?.status === 'queued' && !busy && <Button type="button" size="sm" variant="outline" disabled={submissionPaused}
          onClick={() => void drive({ resumeSerial: batch.id })}>{t('继续循环')}</Button>}
        {hasQueuedRounds && <Button type="button" size="sm" variant="outline"
          onClick={() => { if (window.confirm(t('结束循环只取消未提交的轮次，已提交的任务继续跟踪。'))) void drive({ stopSerial: batch.id }) }}>
          {t('结束循环')}
        </Button>}
      </div>}
      <ol className={batch.items.length === 1 ? 'grid gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
        {batch.items.map((item, index) => {
          const snapshot = item.variant?.snapshot ?? batch.snapshot
          const privateJob=jobIsPrivate(item.id,snapshot.recipe,privacyMarks)
          const restricted = !privacyReady || safeMode && (recipeHasRestrictedReference(snapshot.recipe) || privateJob || history.some(row=>item.resultId===row.id&&outputIsPrivate(row,privacyMarks)))
          const result = restricted ? undefined : results[index]
          const rescue = !restricted && !result ? state.rescueImages[item.id] : undefined
          const refs = requestReferencePlan(snapshot.recipe, provider === 'seedance' && snapshot.settings.sendStitchedSheet)
          const live = busy && (item.status === 'running' || item.status === 'preparing' || item.status === 'submitting')
          const savedFailed = item.failure === 'save' || Boolean(rescue)
          const actionLabel = savedFailed ? '已出图 · 本机未保存' : item.failure === 'download'
            ? '已出图 · 未取回图片' : item.status === 'running' && paused ? '已暂停' : STATUS[item.status]
          const capacityHold = isRunningHubCapacityHold(item)
          const guidance = batchFailureGuidance(item)
          const rejection = item.status === 'failed' && item.failure === 'rejected' ? item.runningHubRejection : undefined
          const rejectionHint = rejection && runningHubRejectionHint(rejection)
          const needsAttention = item.status === 'unknown' || item.status === 'attention'
          const showDiscard = ['queued', 'attention', 'unknown'].includes(item.status) || (paused && !busy && item.status === 'running')
          return (
            <li key={item.id} id={'studio-task-' + item.id} className={'min-w-0 overflow-hidden rounded-lg border bg-background' + (targetItem === item.id ? ' ring-2 ring-primary' : '')}>
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-1 px-3 py-1.5 text-xs">
                {item.status === 'queued' && privacyReady && !privateJob ? <label className="flex cursor-pointer items-center gap-1.5 font-medium tabular-nums">
                  <input type="checkbox" checked={checked.has(item.id)} onChange={() => toggle(item.id)}
                    aria-label={t('选择任务 #{n}', { n: index + 1 })} />#{index + 1}
                </label> : <span className="font-medium tabular-nums">#{index + 1}</span>}
                <span className={needsAttention || item.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{t(actionLabel)}</span>
              </div>
              {privacyReady && <div className="px-2"><ManualPrivacyTag kind="job" id={item.id} inherited={recipeIsPrivate(snapshot.recipe,privacyMarks)} /></div>}
              {restricted ? <p className="p-3 text-xs text-muted-foreground">{t('此轮素材在安全模式下隐藏。')}</p> : batch.serial && <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">{item.variant?.summary ?? batch.summary}</p>}
              {restricted && item.status === 'done' ? null : result ? <>
                <button type="button" aria-label={t('放大生成结果')} className="block aspect-[4/5] w-full cursor-zoom-in bg-muted" onClick={() => zoom(result.imageUrl)}>
                  <img src={result.imageUrl} alt={t('生成结果') + ' ' + (index + 1)} className="size-full object-contain" />
                </button>
                <div className="flex min-h-12 flex-wrap items-center gap-1 p-2">
                  <Button variant="ghost" size="icon-sm" title={t('下载图片')} aria-label={t('下载图片')} asChild>
                    <a href={result.imageUrl} download={`zzai-${index + 1}.${extension(result.imageUrl)}`}><DownloadIcon /></a>
                  </Button>
                  <Button variant="ghost" size="icon-sm" title={t('对比参考')} aria-label={t('对比参考')} onClick={() => compare(result)}><ScanSearchIcon /></Button>
                  <RetainHistoryButton item={result} />
                  <GalleryPublishButton item={result} />
                  <EditBranchButton item={result} compact />
                  <LocalInpaintButton item={result} compact />
                </div>
              </> : (
                <div className="flex aspect-[4/5] min-h-0 flex-col gap-2 overflow-auto bg-muted/50 p-3 text-xs">
                  {live && <LoaderCircleIcon className="size-4 animate-spin" />}
                  {item.status === 'preparing' && <span className="text-muted-foreground">{t('可能已上传参考图，尚未提交生成。')}</span>}
                  {(needsAttention || item.status === 'failed') && <CircleAlertIcon className="size-4 text-destructive" />}
                  {item.status === 'done' && <span className="text-muted-foreground">{t('历史图片已删除')}</span>}
                  {rescue && <>
                    <img src={rescue} alt={t('已取回的成片')} className="max-h-36 w-full rounded-lg object-contain" />
                    <p className="text-muted-foreground">{t('成片暂存在本窗口。请先另存，关闭页面后只能按原任务查询。')}</p>
                    <Button size="sm" type="button" asChild>
                      <a href={rescue} download={`t8-recovered-${index + 1}.${extension(rescue).replace('jpeg','jpg')}`}><DownloadIcon />{t('另存这张成片')}</a>
                    </Button>
                  </>}
                  {(guidance || progress[item.id]) && <p className="max-h-24 overflow-auto break-words text-muted-foreground">{t(guidance || progress[item.id].message)}</p>}
                    {rejection && <p className="break-words text-xs text-muted-foreground">
                      {rejection.code === undefined
                        ? t('RunningHub 提交响应：HTTP {http}', { http: rejection.http })
                        : t('RunningHub 提交响应：HTTP {http} · 错误码 {code}', { http: rejection.http, code: rejection.code })}
                      {rejectionHint && <> {t(rejectionHint)}</>}
                    </p>}
                  {item.status === 'unknown' && (
                    <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => {
                      event.preventDefault()
                      if (recovery?.itemId === item.id && recovery.taskId.trim()) {
                        void drive({ manual: true, recover: { itemId: item.id, taskId: recovery.taskId.trim() } })
                      }
                    }}>
                      <Input value={recovery?.itemId === item.id ? recovery.taskId : ''} aria-label={t('已确认的任务编号')}
                        placeholder={t('已确认的任务编号')} onChange={(event) => setRecovery({ itemId: item.id, taskId: event.target.value })} />
                      <Button type="submit" variant="outline" size="sm" disabled={recovery?.itemId !== item.id || !recovery.taskId.trim()}>{t('按编号恢复（只查询）')}</Button>
                    </form>
                  )}
                  <div className="mt-auto flex min-w-0 flex-wrap gap-1">
                    {(item.status === 'attention' || rescue) && item.task && (
                      <Button variant="outline" size="sm" onClick={() => void drive({ manual: true, resume: item.id })}><ScanSearchIcon />{t('查询原任务')}</Button>
                    )}
                    {item.failure === 'access' && <Button variant="ghost" size="sm" asChild><Link to="/settings">{t('检查渠道设置')}</Link></Button>}
                    {capacityHold && <Button variant="outline" size="sm" onClick={() => void drive({ requeueLimited: item.id })}>
                      <RotateCcwIcon />{t('移回本地待提交')}
                    </Button>}
                    {!capacityHold && item.status === 'failed' && !item.error?.startsWith('已放弃') && (
                      <Button variant="outline" size="sm" disabled={submissionPaused} onClick={() => void drive({ manual: true, retry: item.id })}><RotateCcwIcon />{t('重试')}</Button>
                    )}
                    {showDiscard && (
                      <Button variant="ghost" size="icon-sm" title={t('放弃本地跟踪')} aria-label={t('放弃本地跟踪')}
                        onClick={() => {
                          if (item.status === 'queued' || window.confirm(t('放弃记录不会取消服务器任务。确定放弃？'))) void drive({ manual: true, discard: item.id })
                        }}><Trash2Icon /></Button>
                    )}
                  </div>
                </div>
              )}
              {!result && <div className="min-h-12" aria-hidden="true" />}
              {!restricted && item.referenceBindings && <div className="border-t p-2 text-xs">
                <RequestReferenceList refs={refs} runningHub bindings={item.referenceBindings} />
              </div>}
            </li>
          )
        })}
      </ol>
    </Section>
  )
}
