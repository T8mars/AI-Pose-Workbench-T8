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
  repairList, openIssues, MAX_REPAIR_POINTS, REPAIR_KINDS, type Rect, type RepairKind,
  type ReviewAction, type ReviewFilter, type Reviews, type Review,
} from '@/lib/photoSurvey'
import { filterName, repairName, surveyText as label } from '@/lib/photoSurveyLabels'
import { useStudio } from '@/store/studioStore'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import type { GenerationHistoryItem } from '@/types/gallery'
import { surveyStamp } from '@/lib/repairRelay'
import { LocalInpaintButton } from './LocalInpaintButton'
import { editableRasterHref } from '@/lib/localInpaintBrowser'
import { PhotoSurveyContinue } from './PhotoSurveyContinue'
import { deliveryVersions,versionScope,type Family,type VersionChoices } from '@/lib/deliveryVersions'
import { historyDelivery, verifyHistoryPasses } from '@/lib/passedPhotos'
import { historyRounds } from '@/lib/surveyRounds'
import { HistoryRoundReview } from './HistoryRoundReview'
import { PassedDownload } from './PassedDownload'
import { PhotoSurveyViewport } from './PhotoSurveyViewport'
import type { FolderOrigin } from '@/lib/folderBridge'
import { CompareFolderMark } from './FolderMatch'

const filters: ReviewFilter[] = ['all', 'pending', 'pass', 'repair', ...ISSUES, 'retained']
const zones = {
  face: { x: 0.5, y: 0.18, zoom: 3.5 },
  costume: { x: 0.5, y: 0.43, zoom: 2 },
  pose: FIT,
  limbs: { x: 0.5, y: 0.76, zoom: 1.8 },
}

export function PhotoSurvey({ items, initialId, initialPin, close, checked, seriesHeader, origins }: {
  initialPin?:string
  origins?: Map<string,Omit<FolderOrigin,'live'>>
  seriesHeader?: React.ReactNode
  items: GenerationHistoryItem[]; initialId?: string; close: () => void; checked?: boolean
}) {
  const { privacyMarks, privacyReady, seedanceBatch, history } = useStudio()
  const [activeId, setActiveId] = useState(initialId)
  const [pinnedKey, setPinnedKey] = useState<string|undefined>(initialPin)
  const [choices,setChoices]=useState<VersionChoices>(new Map())
  const [perPage, setPerPage] = useState(4)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [zoom, setZoom] = useState({ left: FIT, right: FIT, split: false, target: '' })
  const [drawing, setDrawing] = useState(false)
  const [reviews, setReviews] = useState<Reviews>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [roundMode,setRoundMode]=useState(false)
  const [packing, setPacking] = useState(false)
  const latestItems = useRef(items)
  const zoomToMark = useRef<(rect?: Rect) => void>(null)
  const [last, setLast] = useState<{ key: string; value?: Review }>()
  const [newKind, setNewKind] = useState<{ key: string; kind: RepairKind }>()
  const marking = useRef(false)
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
  const selectedKey = current ? reviewKey(current.item) : ''
  const split = !!pinned && zoom.split
  const view = split && zoom.target !== selectedKey ? FIT : zoom.right
  const pinnedView = pinned ? zoom.left : view
  function setView(next: typeof FIT, left = false) {
    if (split) {
      setZoom({ split, target: selectedKey, left: left ? next : pinnedView, right: left ? view : next })
      return
    }
    // Relinking preserves each crop. Apply only the delta on the next drag.
    const start = left ? pinnedView : view
    const other = left ? view : pinnedView
    const linked = next === FIT ? FIT : surveyZoom({
      x:other.x+next.x-start.x, y:other.y+next.y-start.y, zoom:other.zoom,
    }, other.zoom * next.zoom / start.zoom)
    setZoom({ split:false, target:selectedKey, left:left?next:linked, right:left?linked:next })
  }
  const { active: at, points } = repairList(current?.review)
  const focusPoint = points[at]
  const kindFor = (item: GenerationHistoryItem) => {
    const key = reviewKey(item)
    return newKind?.key === key ? newKind.kind : reviews?.[key]?.issues.at(-1) ?? 'other'
  }
  const page = current ? Math.floor(rows.indexOf(current) / perPage) : 0
  const cards = pinned ? (current ? [pinned,current] : [pinned]) : rows.slice(page * perPage, (page + 1) * perPage)
  const pages = Math.ceil(rows.length / perPage)
  const columns = cards.length === 1 ? 'grid-cols-1' : cards.length === 2 ? 'grid-cols-2'
    : cards.length === 3 ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'
  const downloadCount = useMemo(() => surveyArchive(items, privacyMarks).length, [items, privacyMarks])
  const passed = useMemo(() => privacyReady && reviews ? historyDelivery(items, privacyMarks, reviews, seedanceBatch.batches,false,seedanceBatch.shoots) : undefined,
    [items, privacyReady, privacyMarks, reviews, seedanceBatch.batches,seedanceBatch.shoots])
  const picked = useMemo(() => checked && privacyReady ? historyDelivery(items,privacyMarks,{},seedanceBatch.batches,true,seedanceBatch.shoots) : undefined,
    [items,checked,privacyReady,privacyMarks,seedanceBatch.batches,seedanceBatch.shoots])
  const versions=useMemo(()=>versionScope(items,history,privacyMarks),[items,history,privacyMarks])
  const delivery=deliveryVersions(passed?.files??[],versions,choices)
  const checkDelivery=picked?deliveryVersions(picked.files,versions,choices):undefined
  const problems=checkDelivery??delivery
  const pending=problems.pending[0]??delivery.pending[0]
  // A checked export deliberately does not require approval. Preserve both
  // independent gates without calling a valid checked choice out of date.
  const stale=problems.stale
  const checkedOnly=!!checkDelivery&&!checkDelivery.stale&&delivery.stale
  const changed=problems.missing||delivery.missing
  const canChoose=new Set((picked??passed)?.files.map(f=>f.key))
  const currentFamily=versions.byKey.get(selectedKey)
  function compareFamily(group:Family){
    const [first,...others]=group.members
    if(!others.length)return
    const i=others.findIndex(m=>m.id===current?.item.id)
    const next=others[pinnedKey===reviewKey(first)?(i+1)%others.length:Math.max(0,i)]
    setRoundMode(false);setDrawing(false);setFilter('all')
    setPinnedKey(reviewKey(first));setActiveId(next.id)
    setZoom({left:FIT,right:FIT,target:'',split:false})
  }
  function choose(group:Family,key:string){
    const next=new Map(choices)
    if(next.get(group.root)?.key===key)next.delete(group.root)
    else if(canChoose.has(key))next.set(group.root,{key,signature:group.signature})
    setChoices(next)
  }
  const roundGroups=useMemo(()=>!checked&&privacyReady?historyRounds(items,seedanceBatch.batches,privacyMarks,seedanceBatch.shoots):[],
    [items,checked,seedanceBatch.batches,seedanceBatch.shoots,privacyReady,privacyMarks])
  const roundView=roundMode&&roundGroups.length>0&&!!reviews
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
    const key = reviewKey(item)
    if (!reviews || saving || marking.current || key === pinnedKey) return
    setDrawing(false)
    marking.current = true
    setSaving(true)
    setError('')
    try {
      const saved = await idbUpdate<Reviews>(SURVEY_KEY, old => {
        if (JSON.stringify(readReviews(old)[key]) !== JSON.stringify(reviews[key])) throw Error('Another review changed')
        return reviewChange(old, item, action, history)
      })
      if (typeof action === 'object' && 'restore' in action) setLast(undefined)
      else if (!(typeof action === 'object' && 'point' in action && action.action === 'choose'))
        setLast({ key, value: reviews[key] })
      if (typeof action === 'string' && action !== 'pass') setNewKind({ key, kind: action })
      setReviews(saved)
    } catch {
      setReviews(await idbRead<Reviews>(SURVEY_KEY).then(readReviews).catch(() => reviews))
      setLast(undefined)
      setError(label('标记保存失败，本次修改未生效。', 'Could not save the review. No changes made.', 'บันทึกไม่ได้ การแก้ไขไม่มีผล'))
    } finally { marking.current = false; setSaving(false) }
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

  const localHelp = label('标记仅存本机，框选不是蒙版。通过不占保留名额，下载通过图仅含本范围可交付的本机原图（排除私密和受限项）。',
    'Local marks are not masks. Passing does not use a keep slot. Passed ZIP excludes private, restricted and non-local images.',
    'เครื่องหมายในเครื่องไม่ใช่มาสก์ รูปที่ผ่านไม่ใช้โควตาเก็บ ZIP ไม่รวมรูปส่วนตัว ถูกจำกัด หรืออยู่นอกเครื่อง')
  return <Dialog open onOpenChange={open => { if (!open && !saving && !packing) close() }}>
    <DialogContent onKeyDown={event => {
      if (roundView || !pinned || !current || drawing || saving || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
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
          <DialogTitle>{seriesHeader?t('整套选片'):label('整组选片', 'Photo survey', 'คัดเลือกรูป')} · {roundView?items.length:rows.length}/{items.length}</DialogTitle>
          {!!roundGroups.length&&<Button size="sm" variant={roundView?'default':'outline'} disabled={saving||packing||!reviews} aria-pressed={roundView}
            onClick={()=>{setDrawing(false);setRoundMode(!roundView)}}>{roundView?label('普通选片','Standard view','มุมมองปกติ'):label('每轮选一张','One per round','เลือกหนึ่งรูปต่อรอบ')}</Button>}
          {!roundView&&<select className="h-8 max-w-full rounded-md border bg-background px-2 text-xs"
            aria-label={label('筛选选片标记', 'Filter reviews', 'กรองเครื่องหมาย')} value={filter}
            onChange={e => {
              const next = e.target.value as ReviewFilter
              setFilter(next)
              selectPhoto(current && reviewMatches(next, current.item, current.review) ? current.item.id : undefined)
            }}>
            {filters.map(value => <option key={value} value={value}>{filterName(value)}</option>)}
          </select>}
          <PassedDownload files={delivery.files} skipped={passed?.skipped} disabled={!privacyReady || saving || packing || delivery.blocked}
            scope={checked ? label('勾选范围','Checked only','เฉพาะที่เลือก') : label('本组选片','Current group','กลุ่มนี้')}
            verify={part => verifyHistoryPasses(part,latestItems.current,false,{scope:versions,reviews:reviews??{}})} />
          {picked&&checkDelivery&&<PassedDownload checked files={checkDelivery.files} skipped={picked.skipped} disabled={!privacyReady || saving || packing || checkDelivery.blocked}
            scope={label('不要求通过','Pass not required','ไม่ต้องผ่าน')}
            verify={part=>verifyHistoryPasses(part,latestItems.current,true,{scope:versions,reviews:reviews??{}})}/>}
          <Button variant="outline" size="sm" disabled={!downloadCount || packing || !privacyReady} onClick={() => void download()}>
            <DownloadIcon />{label('下载本组保留图', 'ZIP kept photos', 'ดาวน์โหลดรูปที่เก็บ')} ({downloadCount})
          </Button>
        </div>
        {(changed||pending||stale||choices.size>0||!!currentFamily&&currentFamily.members.length>1)&&
          <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-muted/60 px-2 py-1 text-xs">
            <span role="status">{changed?t('缺少原版或无法核验关联，请重新选择交付范围。')
              :stale?t('版本、范围或通过标记已变，请撤回后重新指定。')
              :pending?t('同一张有 {n} 个版本，请指定交付版。',{n:pending.members.length})
              :checkedOnly?t('指定版未标为通过，可下载勾选图。要下载通过图，请先标记通过或撤回指定。')
              :choices.size?t('本次已指定 {n} 组，不改通过和保留标记。',{n:choices.size})
              :t('通过多个版本后，可指定本次交付版。')}</span>
            {pending&&<Button size="xs" variant="outline" disabled={saving||packing} onClick={()=>compareFamily(pending)}>
              {pinnedKey===reviewKey(pending.members[0])&&pending.members.length>2?t('下个版本'):t('对比版本')}</Button>}
            {choices.size>0&&<Button size="xs" variant="outline" onClick={()=>setChoices(new Map())} disabled={packing||saving}>{t('撤回全部指定')}</Button>}
            <span className="text-muted-foreground">{t('仅影响通过图、勾选图和回选，保留图另存全部保留项。')}</span>
          </div>}
        {seriesHeader}
        <DialogDescription className="text-xs">{localHelp}</DialogDescription>
        {!roundView&&<div className="flex flex-wrap items-center gap-1.5">
          {pinned&&<Button size="sm" variant={split?'default':'outline'} aria-pressed={split} onClick={()=>{
            setZoom({split:!split,target:selectedKey,left:pinnedView,right:view})
          }}>{split?t('一起看'):t('分开看')}</Button>}
          {split&&<label className="flex items-center gap-1.5 text-xs tabular-nums">
            {t('左图')}
            <input aria-label={t('左图缩放')} className="w-20 cursor-pointer accent-primary" type="range" min="1" max="8" step="0.1"
              value={pinnedView.zoom} onChange={event=>setView(surveyZoom(pinnedView,Number(event.target.value)),true)}/>
            {pinnedView.zoom.toFixed(1)}×
          </label>}
          <label className="flex items-center gap-1.5 text-xs tabular-nums">
            {split?t('右图'):label('同步放大', 'Linked zoom', 'ซูมพร้อมกัน')}
            <input className="w-20 cursor-pointer accent-primary sm:w-28" type="range" min="1" max="8" step="0.1"
              aria-label={split?t('右图缩放'):t('同步放大')} value={view.zoom} onChange={event => setView(surveyZoom(view, Number(event.target.value)))} />
            {view.zoom.toFixed(1)}×
          </label>
          <Button size="icon-sm" variant="outline" aria-label={t('适应窗口')} title={t('适应窗口')}
            onClick={() => { setZoom({left:FIT,right:FIT,split,target:selectedKey}); setDrawing(false) }}><RotateCcwIcon /></Button>
          <div role="group" aria-label={split?t('右图查看区域'):label('同步查看区域', 'View area', 'ดูพื้นที่')} className="flex flex-wrap gap-0.5 rounded-md bg-muted p-0.5">
            {ISSUES.map(key => <Button key={key} size="xs" variant="ghost" onClick={() => {
              setDrawing(false)
              setView(zones[key])
            }}>{filterName(key)}</Button>)}
          </div>
          <Button size="sm" variant={drawing ? 'default' : 'outline'} aria-pressed={drawing} disabled={!reviews || saving}
            onClick={() => setDrawing(value => !value)}><ScanIcon />{label('框选', 'Mark area', 'ตีกรอบ')}</Button>
          {drawing && current && <select aria-label={label('新框类型','New area type','ชนิดกรอบใหม่')} className="h-8 rounded border bg-background px-2 text-xs"
            value={kindFor(current.item)} onChange={e => setNewKind({key:selectedKey,kind:e.target.value as RepairKind})}>
            {REPAIR_KINDS.map(kind => <option key={kind} value={kind}>{repairName(kind)}</option>)}
          </select>}
          <span className="text-xs text-muted-foreground">{drawing
            ? label('在一张图上拖出标记框', 'Drag a box on one image', 'ลากกรอบบนรูปหนึ่งรูป')
            : label('放大后拖动任一张', 'Zoom, then drag any image', 'ซูมแล้วลากรูปใดก็ได้')}</span>
          {items.length > 1 && <Button size="sm" variant={pinned ? 'default' : 'outline'} aria-pressed={!!pinned}
            disabled={saving || (!pinned && rows.length < 2)} onClick={() => {
              setDrawing(false)
              setZoom({split:false,target:'',left:view,right:view})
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
        </div>}
      </DialogHeader>
      {roundView&&reviews?<HistoryRoundReview groups={roundGroups} reviews={reviews} history={history} origins={origins}
        busy={saving||packing} setBusy={setSaving} update={saved=>{setLast(undefined);setReviews(saved)}}/>:<>
      <div ref={setScroller} className="min-h-0 min-w-0 overflow-y-auto p-1">
        {cards.length ? <div key={pinned ? 'pinned' : page + ':' + perPage} className={'grid min-h-full auto-rows-fr gap-3 ' + columns}>
          {cards.map(({ item, index, review }) => {
            const fixed = item === pinned?.item
            const active = current?.item.id === item.id
            const source = projected.get(item.id)
            const origin = origins?.get(item.id)
            const key=reviewKey(item)
            const group=versions.byKey.get(key)
            const chosen=group&&choices.get(group.root)?.key===key
            const title = '#' + (index + 1) + ' · ' + item.recipeSummary
            return <div key={item.id} data-current={active} className={'flex min-h-52 min-w-0 flex-col overflow-hidden rounded-lg border ' +
              (active ? 'border-primary ring-2 ring-primary ring-offset-1 ring-offset-background' : '')}>
              <PhotoSurveyViewport imageUrl={item.imageUrl} alt={title} view={fixed?pinnedView:view} onView={next=>setView(next,fixed)} drawing={!fixed && drawing} box={review?.box}
                points={review?.points} activePoint={review?.active} zoomToMark={active ? zoomToMark : undefined}
                activate={() => selectPhoto(item.id)} onBox={box => {
                  if (repairList(review?.shelved ?? review).points.length >= MAX_REPAIR_POINTS) {
                    setError(label('每张最多三处，请先清除一处。','Up to three areas. Clear one first.','สูงสุดสามกรอบ กรุณาลบหนึ่งกรอบก่อน'))
                    return
                  }
                  const kind = drawing && current && newKind?.key === selectedKey ? newKind.kind : kindFor(item)
                  void mark(item, { append: box, kind })
                }} />
              <button type="button" className="min-w-0 cursor-pointer p-2 text-left text-xs hover:bg-muted" aria-pressed={active} disabled={fixed}
                onClick={() => selectPhoto(item.id)} title={title}>
                <span className="flex items-center gap-1 font-medium">
                  {item.retained && <BookmarkIcon className="size-3 shrink-0 fill-current" />}
                  <span className="truncate">{fixed && t('固定参考') + ' · '}{title}</span>
                </span>
                <span className="mt-1 block truncate text-muted-foreground">
                  {source?.round && <>{label('轮次', 'Round', 'รอบ')} {source.round} · </>}
                  {source?.copy && <>{label('份次','Copy','สำเนา')} {source.copy} · </>}
                  {source && source.position !== index + 1 && <>{label('批内', 'Batch', 'ในชุด')} #{source.position} · </>}
                  {review?.pass ? filterName('pass') : review ? <span className="text-amber-700 dark:text-amber-300">
                    {openIssues(review).map(filterName).join(' / ') || filterName('repair')}
                  </span> : filterName('pending')}
                </span>
              </button>
              {group&&group.members.length>1&&<div className="flex flex-wrap items-center justify-between gap-1 px-2 pb-2 text-xs">
                <b>{group.root===key?t('原版'):t('返修版')} · {group.members.indexOf(item)+1}/{group.members.length}</b>
                {(chosen||canChoose.has(key))&&<Button size="xs" variant={chosen?'default':'outline'} aria-pressed={!!chosen}
                  disabled={saving||packing} onClick={()=>choose(group,key)}>{chosen?t('已指定 · 撤回'):t('交付用这版')}</Button>}
              </div>}
              {origin&&reviews&&<CompareFolderMark source={origin} item={item} busy={saving||packing}
                update={next=>{setLast(undefined);setReviews(next)}}/>}
            </div>
          })}
        </div> : <p role="status" className="grid h-full place-content-center text-muted-foreground">{t('没有匹配的历史记录')}</p>}
      </div>
      <div className="min-w-0 space-y-2">
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {pinned && !current && <p role="status" className="text-sm">{t('当前筛选没有候选图，请更换筛选或取消固定。')}</p>}
        {current && (focusPoint || last?.key === selectedKey) && <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
          {focusPoint && <>
            <span className="font-medium">{label('返修点','Edit areas','จุดแก้ไข')} {points.length}/{MAX_REPAIR_POINTS}</span>
            {points.map((point,i) => <Button key={i} size="xs" disabled={saving} aria-pressed={at === i}
              variant={at === i ? 'secondary' : 'outline'} onClick={() => {
                setDrawing(false)
                zoomToMark.current?.(point.box)
                if (at !== i) void mark(current.item, {point:i,action:'choose'})
              }}>{i+1} · {repairName(point.kind)}{point.done ? ' ✓' : ''}</Button>)}
            <select className="h-7 rounded border bg-background px-1" aria-label={label('所选框类型','Selected area type','ชนิดกรอบที่เลือก')}
              disabled={saving} value={focusPoint.kind}
              onChange={e => void mark(current.item, {point:at,action:'label',kind:e.target.value as RepairKind})}>
              {REPAIR_KINDS.map(kind => <option key={kind} value={kind}>{repairName(kind)}</option>)}
            </select>
            <Button size="xs" variant="outline" disabled={saving} onClick={() => void mark(current.item, {point:at,action:'toggle'})}>
              {focusPoint.done ? label('重新打开此处','Reopen area','เปิดจุดนี้อีกครั้ง') : label('此处已处理','Mark area done','จุดนี้เสร็จแล้ว')}
            </Button>
          </>}
          {last?.key === selectedKey && <Button size="xs" variant="ghost" disabled={saving} onClick={() => {
            void mark(current.item, { restore:last.value })
            setView(FIT)
          }}>{label('撤销上次标记','Undo last mark','เลิกทำเครื่องหมาย')}</Button>}
        </div>}
        {current && <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="mr-1 text-xs font-medium">#{current.index + 1} · {filterName('repair')}</span>
            {ISSUES.map(key => <Button key={key} size="sm" className="px-2 text-xs" disabled={!reviews || saving}
              aria-label={filterName('repair') + ' · ' + filterName(key)} aria-pressed={!!current.review?.issues.includes(key)}
              variant={current.review?.issues.includes(key) ? 'default' : 'outline'} onClick={() => void mark(current.item, key)}>
              {filterName(key)}
            </Button>)}
            {current.review?.box && <>
              {privacyReady && !saving && !outputIsPrivate(current.item, privacyMarks) && editableRasterHref(current.item.imageUrl) &&
                <LocalInpaintButton key={reviewKey(current.item)+':'+at} item={current.item} survey={{
                  stamp:surveyStamp(current.item,current.review),box:current.review.box, issues:focusPoint ? repairName(focusPoint.kind) : '', onSaved:close,
                }} />}
              <Button size="icon-sm" variant="outline" aria-label={label('放大标记框', 'Zoom to mark', 'ซูมกรอบ')}
                onClick={() => { setDrawing(false); zoomToMark.current?.() }}><Maximize2Icon /></Button>
              <Button size="sm" variant="outline" disabled={saving} onClick={() => void mark(current.item, { point:at, action:'delete' })}>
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
      </>}
    </DialogContent>
  </Dialog>
}
