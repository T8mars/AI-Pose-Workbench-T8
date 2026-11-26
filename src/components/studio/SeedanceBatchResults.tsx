import { useState } from 'react'
import { CircleAlertIcon, DownloadIcon, LoaderCircleIcon, RotateCcwIcon, ScanSearchIcon, Trash2Icon } from 'lucide-react'
import { GalleryPublishButton } from '@/components/common/GalleryPublishButton'
import { Section } from '@/components/common/FormSection'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import type { useSeedanceBatch } from '@/store/useSeedanceBatch'
import type { GenerationHistoryItem } from '@/types/gallery'
import { batchProvider, type SeedanceBatch } from '@/lib/seedanceBatch'
import { PROVIDER_META } from '@/services/aiGenerator'

const STATUS = {
  queued: '未提交', submitting: '提交中', running: '生成中…', attention: '待恢复查询',
  unknown: '待确认任务', done: '已完成', failed: '生成失败',
} as const

export function SeedanceBatchResults({ state, history, zoom, compare }: {
  state: ReturnType<typeof useSeedanceBatch>
  history: GenerationHistoryItem[]
  zoom: (url: string) => void
  compare: (item: GenerationHistoryItem) => void
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { batches, busy, paused, drive, error, pause } = state
  const batch = batches.find((entry) => entry.id === selectedId) ?? batches.at(-1)
  const items = batches.flatMap((entry) => entry.items)
  const active = items.filter((item) => item.status === 'running' || item.status === 'submitting').length
  const queued = items.filter((item) => item.status === 'queued').length
  const hasKnown = items.some((item) => item.status === 'running' || item.status === 'attention')
  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {t('运行 {active} · 待提交 {queued}', { active, queued })}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {busy && !paused && <Button size="sm" variant="outline" onClick={() => void pause()}>{t('暂停跟踪（保留记录）')}</Button>}
            {(paused || !busy) && hasKnown && <Button size="sm" variant="outline" onClick={() => void drive({ manual: true })}>{t('恢复跟踪')}</Button>}
            {queued > 0 && (paused || !busy) && <Button size="sm" variant="outline" onClick={() => void drive({ manual: true, submit: true })}>{t('继续未提交')}</Button>}
          </div>
        </div>
        {batches.length > 1 && <div role="group" aria-label={t('生成批次')} className="flex min-w-0 gap-1.5 overflow-x-auto pb-1">
          {[...batches].reverse().map((entry, index) => {
            const completed = entry.items.filter((item) => item.status === 'done').length
            const failed = entry.items.some((item) => item.status === 'failed' || item.status === 'unknown' || item.status === 'attention')
            return <Button key={entry.id} size="sm" variant={entry.id === batch?.id ? 'default' : 'outline'} aria-pressed={entry.id === batch?.id}
              title={entry.snapshot.prompt} onClick={() => setSelectedId(entry.id)}>
              {failed && <CircleAlertIcon className="size-3.5" />}
              {t('批次 {n}', { n: batches.length - index })} <span className="tabular-nums">{completed}/{entry.items.length}</span>
            </Button>
          })}
        </div>}
      </div>
      {error && <p role="alert" className="break-words text-xs text-destructive">{t(error)}</p>}
      {batch && <BatchResultGrid key={batch.id} batch={batch} state={state} history={history} zoom={zoom} compare={compare} />}
    </>
  )
}

function BatchResultGrid({ state, batch, history, zoom, compare }: Parameters<typeof SeedanceBatchResults>[0] & { batch: SeedanceBatch }) {
  const [recovery, setRecovery] = useState<{ itemId: string; taskId: string } | null>(null)
  const [packing, setPacking] = useState(false)
  const { busy, paused, drive, progress } = state
  const complete = batch.items.filter((item) => item.status === 'done').length
  const results = batch.items.map((item) => history.find((entry) => entry.id === item.resultId))
  const resultCount = results.filter(Boolean).length
  const extension = (url: string) => url.match(/^data:image\/(\w+)/)?.[1] || 'png'
  const downloadBatch = async () => {
    if (packing) return
    setPacking(true)
    try {
      const { zipSync } = await import('fflate')
      const files: Record<string, Uint8Array> = {}
      for (const [index, image] of results.entries()) {
        if (!image) continue
        const response = await fetch(image.imageUrl)
        if (!response.ok) throw new Error('图片读取失败')
        files[`zzai-${String(index + 1).padStart(2, '0')}.${extension(image.imageUrl)}`] = new Uint8Array(await response.arrayBuffer())
      }
      const blob = new Blob([zipSync(files, { level: 0 }).buffer as ArrayBuffer], { type: 'application/zip' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `zzai-${batch.createdAt}.zip`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch {
      toast.error(t('整批下载失败'))
    } finally { setPacking(false) }
  }
  return (
    <Section title={t('生成结果')} className="@lg/section:grid-cols-1"
      actions={<div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">{t(PROVIDER_META[batchProvider(batch)].name)}</span>
        <span role="status" className="text-xs tabular-nums text-muted-foreground">{t('已完成 {done}/{total}', { done: complete, total: batch.items.length })}</span>
        {resultCount > 1 && <Button type="button" variant="outline" size="sm" disabled={packing} onClick={() => void downloadBatch()}>
          {packing ? <LoaderCircleIcon className="animate-spin" /> : <DownloadIcon />}{t('下载整批')}
        </Button>}
      </div>}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="max-w-full truncate font-mono text-xs text-muted-foreground" title={batch.snapshot.models.seedance.model}>{batch.snapshot.models.seedance.model}</span>
        <time className="text-xs text-muted-foreground tabular-nums" dateTime={new Date(batch.createdAt).toISOString()}>{new Date(batch.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      </div>
      <ol className={batch.items.length === 1 ? 'grid gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
        {batch.items.map((item, index) => {
          const result = results[index]
          const live = busy && (item.status === 'running' || item.status === 'submitting')
          const actionLabel = item.status === 'running' && paused ? '已暂停' : STATUS[item.status]
          const needsAttention = item.status === 'unknown' || item.status === 'attention'
          const showDiscard = ['queued', 'attention', 'unknown'].includes(item.status) || (paused && !busy && item.status === 'running')
          return (
            <li key={item.id} className="min-w-0 overflow-hidden rounded-lg border bg-background">
              <div className="flex min-h-9 flex-wrap items-center justify-between gap-1 px-3 py-1.5 text-xs">
                <span className="font-medium tabular-nums">#{index + 1}</span>
                <span className={needsAttention || item.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}>{t(actionLabel)}</span>
              </div>
              {result ? <>
                <button type="button" aria-label={t('放大生成结果')} className="block aspect-[4/5] w-full cursor-zoom-in bg-muted" onClick={() => zoom(result.imageUrl)}>
                  <img src={result.imageUrl} alt={t('生成结果') + ' ' + (index + 1)} className="size-full object-contain" />
                </button>
                <div className="flex min-h-12 flex-wrap items-center gap-1 p-2">
                  <Button variant="ghost" size="icon-sm" title={t('下载图片')} aria-label={t('下载图片')} asChild>
                    <a href={result.imageUrl} download={`zzai-${index + 1}.${extension(result.imageUrl)}`}><DownloadIcon /></a>
                  </Button>
                  <Button variant="ghost" size="icon-sm" title={t('对比参考')} aria-label={t('对比参考')} onClick={() => compare(result)}><ScanSearchIcon /></Button>
                  <GalleryPublishButton item={result} />
                </div>
              </> : (
                <div className="flex aspect-[4/5] min-h-0 flex-col gap-2 overflow-auto bg-muted/50 p-3 text-xs">
                  {live && <LoaderCircleIcon className="size-4 animate-spin" />}
                  {(needsAttention || item.status === 'failed') && <CircleAlertIcon className="size-4 text-destructive" />}
                  {item.status === 'done' && <span className="text-muted-foreground">{t('历史图片已删除')}</span>}
                  {(item.error || progress[item.id]) && <p className="max-h-24 overflow-auto break-words text-muted-foreground">{t(item.error || progress[item.id].message)}</p>}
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
                    {item.status === 'failed' && !item.error?.startsWith('已放弃') && (
                      <Button variant="outline" size="sm" onClick={() => void drive({ manual: true, retry: item.id })}><RotateCcwIcon />{t('重试')}</Button>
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
            </li>
          )
        })}
      </ol>
    </Section>
  )
}
