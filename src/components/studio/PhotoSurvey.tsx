import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BookmarkIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, Maximize2Icon, RotateCcwIcon, ScanIcon } from 'lucide-react'
import { RetainHistoryButton } from '@/components/common/RetainHistoryButton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { t } from '@/i18n'
import { buildBatchArchive } from '@/lib/batchArchive'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { outputIsPrivate } from '@/lib/manualPrivacy'
import {
  FIT, ISSUES, readReviews, reviewChange, reviewKey, reviewMatches, surveyArchive, surveySources, surveyZoom, SURVEY_KEY,
  type ReviewAction, type ReviewFilter, type Reviews,
} from '@/lib/photoSurvey'
import { filterName, surveyText as label } from '@/lib/photoSurveyLabels'
import { useStudio } from '@/store/studioStore'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import type { GenerationHistoryItem } from '@/types/gallery'
import { LocalInpaintButton } from './LocalInpaintButton'
import { editableRasterHref } from '@/lib/localInpaintBrowser'
import { PhotoSurveyContinue } from './PhotoSurveyContinue'
import { PhotoSurveyViewport } from './PhotoSurveyViewport'

const filters: ReviewFilter[] = ['all', 'pending', 'pass', 'repair', ...ISSUES, 'retained']
const zones = {
  face: { x: 0.5, y: 0.18, zoom: 3.5 },
  costume: { x: 0.5, y: 0.43, zoom: 2 },
  pose: FIT,
  limbs: { x: 0.5, y: 0.76, zoom: 1.8 },
}

export function PhotoSurvey({ items, initialId, close }: {
  items: GenerationHistoryItem[]; initialId?: string; close: () => void
}) {
  const { privacyMarks, privacyReady, seedanceBatch, history } = useStudio()
  const [activeId, setActiveId] = useState(initialId)
  const [pinnedKey, setPinnedKey] = useState<string>()
  const [perPage, setPerPage] = useState(4)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [view, setView] = useState(FIT)
  const [drawing, setDrawing] = useState(false)
  const [reviews, setReviews] = useState<Reviews>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [packing, setPacking] = useState(false)
  const latestItems = useRef(items)
  const zoomToMark = useRef<() => void>(null)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  useEffect(() => { latestItems.current = items }, [items])
  useEffect(() => {
    let mounted = true
    void idbRead<Reviews>(SURVEY_KEY).then(raw => {
      if (mounted) setReviews(readReviews(raw))
    }).catch(() => {
      if (mounted) setError(label('无法读取本机选片标记。', 'Local reviews could not be read.', 'อ่านเครื่องหมายในเครื่องไม่ได้'))
    })
    return () => { mounted = false; latestItems.current = [] }
  }, [])

  const all = items.map((item, index) => ({ item, index, review: reviews?.[reviewKey(item)] }))
  const pinned = pinnedKey ? all.find(row => reviewKey(row.item) === pinnedKey) : undefined
  const rows = all.filter(row => row !== pinned && reviewMatches(filter, row.item, row.review))
  // A pass/repair mark can remove the active photo from the filtered results.
  // Continue at its successor (or the last remaining photo), not page one.
  const anchor = items.findIndex(item => item.id === activeId)
  const current = rows.find(row => row.index >= anchor) ?? rows.at(-1)
  const page = current ? Math.floor(rows.indexOf(current) / perPage) : 0
  const cards = pinned ? (current ? [pinned,current] : [pinned]) : rows.slice(page * perPage, (page + 1) * perPage)
  const pages = Math.ceil(rows.length / perPage)
  const columns = cards.length === 1 ? 'grid-cols-1' : cards.length === 2 ? 'grid-cols-2'
    : cards.length === 3 ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'
  const downloadCount = useMemo(() => surveyArchive(items, privacyMarks).length, [items, privacyMarks])
  const projected = useMemo(() => surveySources(items, seedanceBatch.batches), [items, seedanceBatch.batches])
  useLayoutEffect(() => {
    const list = scroller
    if (!list) return
    list.scrollTo({ top: 0 })
    const card = list.querySelector<HTMLElement>('[data-current=true]')
    if (card && card.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom) {
      list.scrollTo({ top: card.getBoundingClientRect().top - list.getBoundingClientRect().top - 4 })
    }
  }, [page, perPage, filter, scroller, pinnedKey])

  const position = current ? rows.indexOf(current) : -1
  function stepBy(step: number) {
    const next = rows[position+step]
    if (next && !saving) selectPhoto(next.item.id)
  }
  function selectPhoto(id: string | undefined) {
    if (pinned && id === pinned.item.id) return
    setDrawing(false)
    setActiveId(id)
  }

  async function mark(item: GenerationHistoryItem, action: ReviewAction) {
    if (!reviews || saving || reviewKey(item) === pinnedKey) return
    setDrawing(false)
    setSaving(true)
    setError('')
    try {
      const saved = await idbUpdate<Reviews>(SURVEY_KEY, old => reviewChange(old, item, action, history))
      setReviews(saved)
    } catch {
      setError(label('标记保存失败，本次修改未生效。', 'Could not save the review. No changes made.', 'บันทึกไม่ได้ การแก้ไขไม่มีผล'))
    } finally { setSaving(false) }
  }

  async function download() {
    if (!privacyReady || packing) return
    setPacking(true)
    setError('')
    try {
      const marks = await readPrivacyMarks()
      const entries = surveyArchive(items, marks, projected)
      const bytes = await buildBatchArchive(entries, (url, init) => fetch(url, { ...init, redirect: 'error' }), marks)
      const fresh = await readPrivacyMarks()
      if (entries.some(({ result }) => outputIsPrivate(result, fresh) ||
        !latestItems.current.some(row => row.id === result.id && row.retained && row.imageUrl === result.imageUrl && !outputIsPrivate(row, fresh)))) {
        throw new Error()
      }
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'application/zip' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 't8-survey-' + Date.now() + '-retained.zip'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch { setError(t('保留图下载失败')) }
    finally { setPacking(false) }
  }

  const localHelp = label('标记仅存本机，框选不是蒙版。仅打包本组已保留的非私密本机图。',
    'Local review marks are not masks. ZIP contains only kept, non-private local images from this group.',
    'บันทึกเครื่องหมายในเครื่องเท่านั้น ไม่ใช่มาสก์ ZIP รวมเฉพาะรูปที่เก็บและไม่เป็นส่วนตัวในเครื่อง')
  return <Dialog open onOpenChange={open => { if (!open && !saving && !packing) close() }}>
    <DialogContent onKeyDown={event => {
      if (!pinned || !current || drawing || saving || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
          !(event.target instanceof HTMLElement) || event.target.isContentEditable || event.target.closest('input,select,textarea') ||
          event.target.closest('[role=dialog]') !== event.currentTarget) return
      const key = event.key.toLowerCase()
      if (key !== 'j' && key !== 'k') return
      event.preventDefault()
      stepBy(key === 'j' ? 1 : -1)
    }} onEscapeKeyDown={event => {
      if (drawing) { event.preventDefault(); setDrawing(false) }
    }} className="h-[94dvh] w-[97vw] max-w-[97vw] grid-cols-1 grid-rows-[auto_minmax(13.5rem,1fr)_auto] gap-3 overflow-y-auto p-3 sm:max-w-[96vw] sm:p-5">
      <DialogHeader className="min-w-0 gap-2 text-left">
        <div className="flex min-w-0 flex-wrap items-center gap-2 pr-9">
          <DialogTitle>{label('整组选片', 'Photo survey', 'คัดเลือกรูป')} · {rows.length}/{items.length}</DialogTitle>
          <select className="h-8 max-w-full rounded-md border bg-background px-2 text-xs"
            aria-label={label('筛选选片标记', 'Filter reviews', 'กรองเครื่องหมาย')} value={filter}
            onChange={e => {
              const next = e.target.value as ReviewFilter
              setFilter(next)
              selectPhoto(current && reviewMatches(next, current.item, current.review) ? current.item.id : undefined)
            }}>
            {filters.map(value => <option key={value} value={value}>{filterName(value)}</option>)}
          </select>
          <Button variant="outline" size="sm" disabled={!downloadCount || packing || !privacyReady} onClick={() => void download()}>
            <DownloadIcon />{label('下载本组保留图', 'ZIP kept photos', 'ดาวน์โหลดรูปที่เก็บ')} ({downloadCount})
          </Button>
        </div>
        <DialogDescription className="text-xs">{localHelp}</DialogDescription>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1.5 text-xs tabular-nums">
            {label('同步放大', 'Linked zoom', 'ซูมพร้อมกัน')}
            <input className="w-20 cursor-pointer accent-primary sm:w-28" type="range" min="1" max="8" step="0.1"
              value={view.zoom} onChange={event => setView(surveyZoom(view, Number(event.target.value)))} />
            {view.zoom.toFixed(1)}×
          </label>
          <Button size="icon-sm" variant="outline" aria-label={t('适应窗口')} title={t('适应窗口')}
            onClick={() => { setView(FIT); setDrawing(false) }}><RotateCcwIcon /></Button>
          <div role="group" aria-label={label('同步查看区域', 'View area', 'ดูพื้นที่')} className="flex flex-wrap gap-0.5 rounded-md bg-muted p-0.5">
            {ISSUES.map(key => <Button key={key} size="xs" variant="ghost" onClick={() => {
              setDrawing(false)
              setView(zones[key])
            }}>{filterName(key)}</Button>)}
          </div>
          <Button size="sm" variant={drawing ? 'default' : 'outline'} aria-pressed={drawing} disabled={!reviews || saving}
            onClick={() => setDrawing(value => !value)}><ScanIcon />{label('框选', 'Mark area', 'ตีกรอบ')}</Button>
          <span className="text-xs text-muted-foreground">{drawing
            ? label('在一张图上拖出标记框', 'Drag a box on one image', 'ลากกรอบบนรูปหนึ่งรูป')
            : label('放大后拖动任一张', 'Zoom, then drag any image', 'ซูมแล้วลากรูปใดก็ได้')}</span>
          {items.length > 1 && <Button size="sm" variant={pinned ? 'default' : 'outline'} aria-pressed={!!pinned}
            disabled={saving || (!pinned && rows.length < 2)} onClick={() => {
              setDrawing(false)
              setPinnedKey(!pinned && current ? reviewKey(current.item) : undefined)
            }}>{pinned ? t('取消固定') : t('固定左图')}</Button>}
          {pinned && <div className="ml-auto flex items-center gap-1 text-xs tabular-nums">
            <span>{t('只标记右图')} · {position+1}/{rows.length}</span>
            <Button size="xs" variant="outline" disabled={position <= 0 || saving} onClick={()=>stepBy(-1)}>{t('上一张')} K</Button>
            <Button size="xs" variant="outline" disabled={position+1 >= rows.length || saving} onClick={()=>stepBy(1)}>{t('下一张')} J</Button>
          </div>}
          {!pinned && items.length > 2 && <div className="ml-auto flex items-center gap-1">
            <select className="h-8 rounded-md border bg-background px-2 text-xs" aria-label={label('每页张数', 'Photos per page', 'จำนวนรูปต่อหน้า')}
              value={perPage} onChange={e => { setDrawing(false); setPerPage(Number(e.target.value)) }}>
              {[2, 4, 8].map(size => <option key={size} value={size}>{size} / {label('页', 'page', 'หน้า')}</option>)}
            </select>
            <Button size="icon-sm" variant="outline" aria-label={label('上一页', 'Previous page', 'ก่อนหน้า')}
              disabled={!page} onClick={() => selectPhoto(rows[(page - 1) * perPage].item.id)}><ChevronLeftIcon /></Button>
            <span className="px-1 text-xs tabular-nums">{pages ? page + 1 : 0}/{pages}</span>
            <Button size="icon-sm" variant="outline" aria-label={label('下一页', 'Next page', 'ถัดไป')}
              disabled={page + 1 >= pages} onClick={() => selectPhoto(rows[(page + 1) * perPage].item.id)}><ChevronRightIcon /></Button>
          </div>}
        </div>
      </DialogHeader>
      <div ref={setScroller} className="min-h-0 min-w-0 overflow-y-auto p-1">
        {cards.length ? <div key={pinned ? 'pinned' : page + ':' + perPage} className={'grid min-h-full auto-rows-fr gap-3 ' + columns}>
          {cards.map(({ item, index, review }) => {
            const fixed = item === pinned?.item
            const active = current?.item.id === item.id
            const source = projected.get(item.id)
            const title = '#' + (index + 1) + ' · ' + item.recipeSummary
            return <div key={item.id} data-current={active} className={'flex min-h-52 min-w-0 flex-col overflow-hidden rounded-lg border ' +
              (active ? 'border-primary ring-2 ring-primary ring-offset-1 ring-offset-background' : '')}>
              <PhotoSurveyViewport imageUrl={item.imageUrl} alt={title} view={view} onView={setView} drawing={!fixed && drawing} box={review?.box}
                zoomToMark={active ? zoomToMark : undefined}
                activate={() => selectPhoto(item.id)} onBox={box => void mark(item, { box })} />
              <button type="button" className="min-w-0 cursor-pointer p-2 text-left text-xs hover:bg-muted" aria-pressed={active} disabled={fixed}
                onClick={() => selectPhoto(item.id)} title={title}>
                <span className="flex items-center gap-1 font-medium">
                  {item.retained && <BookmarkIcon className="size-3 shrink-0 fill-current" />}
                  <span className="truncate">{fixed && t('固定参考') + ' · '}{title}</span>
                </span>
                <span className="mt-1 block truncate text-muted-foreground">
                  {source?.round && <>{label('轮次', 'Round', 'รอบ')} {source.round} · </>}
                  {source && source.position !== index + 1 && <>{label('批内', 'Batch', 'ในชุด')} #{source.position} · </>}
                  {review?.pass ? filterName('pass') : review ? <span className="text-amber-700 dark:text-amber-300">
                    {review.issues.map(filterName).join(' / ') || filterName('repair')}
                  </span> : filterName('pending')}
                </span>
              </button>
            </div>
          })}
        </div> : <p role="status" className="grid h-full place-content-center text-muted-foreground">{t('没有匹配的历史记录')}</p>}
      </div>
      <div className="min-w-0 space-y-2">
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {pinned && !current && <p role="status" className="text-sm">{t('当前筛选没有候选图，请更换筛选或取消固定。')}</p>}
        {current && <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs font-medium">#{current.index + 1} · {filterName('repair')}</span>
            {ISSUES.map(key => <Button key={key} size="sm" className="px-2 text-xs" disabled={!reviews || saving}
              aria-label={filterName('repair') + ' · ' + filterName(key)} aria-pressed={!!current.review?.issues.includes(key)}
              variant={current.review?.issues.includes(key) ? 'default' : 'outline'} onClick={() => void mark(current.item, key)}>
              {filterName(key)}
            </Button>)}
            {current.review?.box && <>
              {privacyReady && !saving && !outputIsPrivate(current.item, privacyMarks) && editableRasterHref(current.item.imageUrl) &&
                <LocalInpaintButton key={reviewKey(current.item)} item={current.item} survey={{
                  box:current.review.box, issues:current.review.issues.map(filterName).join(' / '), onSaved:close,
                }} />}
              <Button size="icon-sm" variant="outline" aria-label={label('放大标记框', 'Zoom to mark', 'ซูมกรอบ')}
                onClick={() => { setDrawing(false); zoomToMark.current?.() }}><Maximize2Icon /></Button>
              <Button size="sm" variant="outline" disabled={saving} onClick={() => void mark(current.item, { box: undefined })}>
                {label('清除框', 'Clear box', 'ลบกรอบ')}
              </Button>
            </>}
          </div>
          <Button size="sm" variant={current.review?.pass ? 'default' : 'outline'} aria-pressed={!!current.review?.pass}
            disabled={!reviews || saving} onClick={() => void mark(current.item, 'pass')}>{filterName('pass')}</Button>
          <div className="ml-auto flex flex-wrap gap-2">
            <RetainHistoryButton key={current.item.id} item={current.item} />
            <PhotoSurveyContinue key={'continue-' + current.item.id} item={current.item} />
          </div>
        </div>}
      </div>
    </DialogContent>
  </Dialog>
}
