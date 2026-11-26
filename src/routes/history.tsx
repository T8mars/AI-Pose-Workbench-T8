import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { ArrowUpRightIcon, DownloadIcon, HistoryIcon, ScanSearchIcon, SearchIcon, SendIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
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

export const Route = createFileRoute('/history')({
  staticData: { title: '历史记录' },
  component: HistoryPage,
})

type Destination = 'portrait' | 'costume' | 'pose' | 'extra'
const LABELS = { portrait: '人像', costume: '服装', pose: '姿势', extra: '附加参考' } as const

function HistoryPage() {
  const { history, hydrated, removeHistoryItem, clearHistory, setCustomPrompt } = useStudio()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [details, setDetails] = useState<string | null>(null)
  const [comparing, setComparing] = useState<GenerationHistoryItem | null>(null)
  const selected = history.find((item) => item.id === details)
  const term = query.trim().toLowerCase()
  const visible = history.filter((item) => `${item.recipeSummary} ${item.model} ${item.prompt}`.toLowerCase().includes(term))

  return (
    <>
      <PageHeader title={t('历史记录')} actions={<>
        <Button variant="outline" size="sm" asChild><Link to="/studio"><ArrowUpRightIcon />{t('AI 合成台')}</Link></Button>
        {history.length > 0 && <Button variant="ghost" size="sm" onClick={() => {
          if (window.confirm(t('确定清空本地生成记录？'))) clearHistory()
        }}><Trash2Icon />{t('清空')}</Button>}
      </>} />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 sm:max-w-md">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('搜索历史记录')}
            placeholder={t('搜索模型、配方或提示词')} className="pl-9" />
        </div>
        <span className="text-sm text-muted-foreground tabular-nums">{t('生成记录 ({n})', { n: visible.length })}</span>
      </div>
      {!hydrated ? <p role="status" className="text-muted-foreground">{t('正在读取历史记录…')}</p>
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
                    <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString()}</time>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => setDetails(item.id)}><SendIcon />{t('发送')}</Button>
                    <GalleryPublishButton item={item} />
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
        setCustomPrompt(selected.prompt)
        toast.success(t('已恢复该图提示词'))
        void navigate({ to: '/studio' })
      }} />}
      <ReferenceComparisonDialog result={comparing} open={Boolean(comparing)} onOpenChange={(open) => { if (!open) setComparing(null) }} />
    </>
  )
}

function HistoryDetails({ item, close, reuse }: { item: GenerationHistoryItem; close: () => void; reuse: () => void }) {
  const { setPortrait, setCostume, setPose, addExtraImage, recipe } = useStudio()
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
      const response = await fetch(selected.url)
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      const mime = await rasterImageMime(blob)
      if (!mime) throw new Error()
      const raster = blob.slice(0, blob.size, mime)
      const dataUrl = selected.url.startsWith('data:image/') ? selected.url : await blobToDataUrl(raster)
      const name = selected.id === 'result' ? item.recipeSummary || selected.label : selected.label
      if (destination === 'extra') addExtraImage({ name, url: dataUrl })
      else {
        const bitmap = await createImageBitmap(raster)
        try {
          const references = uploadedReferences(name, dataUrl, bitmap.width, bitmap.height, blob.size)
          if (destination === 'portrait') setPortrait(references.portrait)
          else if (destination === 'costume') setCostume(references.costume)
          else setPose(references.pose)
        } finally { bitmap.close() }
      }
      setFeedback({ message: t('已发送到工作台：{slot}', { slot: t(LABELS[destination]) }) })
    } catch { setFeedback({ error: true, message: t('无法读取这张历史图片，请检查原图是否仍可访问。') }) }
    finally { setSending(false) }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !sending) close() }}>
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
          {!item.snapshot && <p className="text-xs text-muted-foreground">{t('这条旧记录没有生成快照，无法确定当时的参考图。')}</p>}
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
            <Button variant="outline" size="icon" title={t('下载图片')} aria-label={t('下载图片')} asChild>
              <a href={selected.url} download={`reference-${selected.id.replace(/[^a-z0-9-]/gi, '-')}.${selected.url.match(/^data:image\/(\w+)/)?.[1] || 'png'}`}><DownloadIcon /></a>
            </Button>
          </div>
          <p role={feedback?.error ? 'alert' : 'status'} className={`min-h-4 wrap-anywhere text-xs ${feedback?.error ? 'text-destructive' : 'text-muted-foreground'}`}>
            {feedback?.message}
          </p>
          {item.prompt && <details className="text-sm">
            <summary className="cursor-pointer">{t('提示词')}</summary>
            <p className="my-2 max-h-36 overflow-auto whitespace-pre-wrap wrap-anywhere text-xs">{item.prompt}</p>
            <Button variant="outline" size="sm" onClick={reuse}>{t('复用词')}</Button>
          </details>}
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
