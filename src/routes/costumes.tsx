import { ZoomViewport } from '@/components/common/ZoomViewport'
import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  PackageOpenIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/lib/notifications'
import { costumesQuery, isNsfwCostume, isNsfwCostumeCategory } from '@/api/gallery'
import { CatalogOrder } from '@/components/common/CatalogOrder'
import { sortCatalogByDate } from '@/lib/galleryRecency'
import { EmptyState } from '@/components/common/EmptyState'
import { CustomReferenceGrid, CustomReferenceUpload, ReferenceLibrarySwitcher } from '@/components/common/CustomReferenceLibrary'
import { PageHeader } from '@/components/common/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { CUSTOM_REFERENCE_SECTIONS, referenceImageUrl } from '@/lib/recipeImages'
import { COSTUME_SOURCES, SHISEI_SOURCE_URLS, costumeSourceId, selectCostumeView } from '@/lib/costumeSources'
import { CHARADB_NOTICE_URL } from '@/lib/charadb'
import { useStudio } from '@/store/studioStore'
import type { CostumeItem } from '@/types/gallery'
import { FAN_COSTUME_CLAIM, FAN_COSTUME_LABEL } from '@/lib/fanCostumePack'
import { FanPackCapacity, FanPackConflict, FanPackOverlap, MAX_PRIVATE_MEDIA_BYTES } from '@/lib/fanPackIndex'
import { fanFullCostume, type readFanZip } from '@/lib/fanPackStorage'
import { costumeName, localSearchText, t, term } from '@/i18n'

export const Route = createFileRoute('/costumes')({
  staticData: { title: '服装穿搭库' },
  loader: ({ context }) => context.queryClient.ensureQueryData(costumesQuery),
  pendingComponent: () => <Skeleton className="h-[540px] rounded-[22px]" />,
  component: CostumesPage,
})

function CostumeThumbnail({ item, onOpen, picked, onToggle }: { item: CostumeItem; onOpen: () => void; picked: boolean; onToggle: () => void }) {
  const [failed, setFailed] = useState(false)
  const openButton = useRef<HTMLButtonElement>(null)
  return <div className="relative aspect-2/3 w-full shrink-0 overflow-hidden rounded-2xl bg-background">
    <button ref={openButton} type="button" aria-label={t('查看 {id} 大图', { id: item.id })} onClick={onOpen} className="relative block h-full w-full cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      {!failed && <img src={referenceImageUrl(item.缩略图)} alt={costumeName(item)} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-contain transition duration-300 group-hover:scale-105" />}
      <span className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
        <span className="rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">{item.id}</span>
        <span className="rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-900">{term(item.分类)}</span>
      </span>
    </button>
    <button type="button" onClick={onToggle} className={cn(
      'absolute bottom-2 left-2 flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow transition',
      picked ? 'bg-emerald-600' : 'bg-black/75 hover:bg-primary'
    )}>
      {picked ? <CheckIcon className="size-3" /> : <PlusIcon className="size-3" />}
      {picked ? t('已选') : t('加入配方')}
    </button>
    {failed && <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-2 text-center">
      <p role="status" className="text-xs text-muted-foreground">{t('图片加载失败')}</p>
      <Button type="button" variant="outline" className="pointer-events-auto min-h-11" aria-label={t('重新加载 {id} 缩略图', { id: item.id })} onClick={() => { setFailed(false); openButton.current?.focus() }}>{t('重新加载')}</Button>
    </div>}
  </div>
}

function CostumesPage() {
  const [library, setLibrary] = useState<'builtin' | 'custom' | 'fan'>('builtin')
  const { recipe, customCostumes, fanCostumes, toggleCostume, setCostume, safeMode } = useStudio()
  const [album, setAlbum] = useState('all')
  const [pendingPack, setPendingPack] = useState<Awaited<ReturnType<typeof readFanZip>> | null>(null)
  const selectedAlbum = fanCostumes.albums.find(entry => entry.id === album)
  const fanItems = selectedAlbum?.items ?? fanCostumes.items
  const label = t(CUSTOM_REFERENCE_SECTIONS.costume)
  const zip = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  const inFlight = useRef(false)

  async function importPack(file: File | undefined) {
    if (!file || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage(null)
    setPendingPack(null)
    try {
      const preview = await fanCostumes.preview(file)
      if (!preview.newCount) setMessage({ error: false, text: t('此套装包已导入，不会重复添加。') })
      else setPendingPack(preview)
      setLibrary('fan')
    } catch (error) {
      setMessage({ error: true, text: importError(error) })
    } finally { setBusy(false); inFlight.current = false }
  }

  function importError(error: unknown) {
    if (error instanceof FanPackCapacity || (error instanceof DOMException && error.name === 'QuotaExceededError')) return t('本地套装空间不足。请先移除不需要的套装；现有图库未改动。')
    if (error instanceof FanPackConflict || error instanceof FanPackOverlap) return t('此 ZIP 与已导入套装的编号冲突，未覆盖任何图片。')
    return t('导入失败：请检查是否为有效的 T8 套装 ZIP，原图库未改动。')
  }

  async function confirmPack() {
    if (!pendingPack || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      const count = await fanCostumes.install(pendingPack.pack)
      setAlbum(pendingPack.pack.info.id)
      setMessage({ error: false, text: count ? t('已导入 {n} 套粉丝套装', { n: count }) : t('此套装包已导入，不会重复添加。') })
      setPendingPack(null)
    } catch (error) {
      setMessage({ error: true, text: importError(error) })
    } finally { setBusy(false); inFlight.current = false }
  }

  async function removeAlbum() {
    if (!selectedAlbum || inFlight.current || !window.confirm(t('移除此套装包的 {n} 套服装？已保存的历史和草稿不会一同删除。', { n: selectedAlbum.items.length }))) return
    inFlight.current = true
    setBusy(true)
    try {
      const removed = await fanCostumes.remove(selectedAlbum.id)
      if (recipe.costume?.source === 'fan' && removed.includes(recipe.costume.id)) setCostume(null)
      setAlbum('all')
      setMessage({ error: false, text: t('已移除 {n} 套本地粉丝服装。', { n: removed.length }) })
    } catch {
      setMessage({ error: true, text: t('无法移除套装包，现有图库未改动。') })
    } finally { setBusy(false); inFlight.current = false }
  }
  const mb = (bytes: number) => (bytes / 1024 ** 2).toFixed(1)

  return (
    <>
      <PageHeader title={t('服装穿搭库')}
        actions={<div className="flex flex-wrap gap-2">
          <CustomReferenceUpload label={t('上传服装')} ready={customCostumes.ready} upload={customCostumes.upload} onOpen={() => setLibrary('custom')} />
          <input data-testid="fan-zip-input" hidden ref={zip} type="file" accept=".zip,application/zip" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            void importPack(file)
          }} />
          <Button variant="outline" size="sm" disabled={!fanCostumes.ready || busy} onClick={() => zip.current?.click()}>
            <PackageOpenIcon />{busy ? t('正在校验套装包…') : t('导入套装 ZIP')}
          </Button>
        </div>} />
      <ReferenceLibrarySwitcher custom={library === 'custom'} count={customCostumes.items.length} label={label}
        onChange={custom => setLibrary(custom ? 'custom' : 'builtin')}
        extra={{ label: t(FAN_COSTUME_LABEL), count: fanCostumes.items.length, active: library === 'fan', onClick: () => setLibrary('fan') }} />
      {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{message.text}</p>}
      {library === 'fan' && <div className="text-sm text-muted-foreground">
        <p>{t('粉丝套装只保存在当前设备的浏览器或客户端中，不写入内置图库。')}</p>
        {pendingPack && <section aria-label={t('确认导入套装')} className="my-2 space-y-2 rounded-lg border p-3">
          {!safeMode && <p className="font-medium text-foreground">{t(pendingPack.pack.info.title)}</p>}
          <p>{t('本次新增 {n} 套，重复 {duplicates} 套，预计占用 {mb} MB；确认后才写入本地。', { n: pendingPack.newCount, duplicates: pendingPack.duplicates, mb: mb(pendingPack.addedBytes) })}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPendingPack(null)}>{t('取消')}</Button>
            <Button type="button" size="sm" disabled={busy} onClick={() => void confirmPack()}>{t('确认导入套装')}</Button>
          </div>
        </section>}
        {fanCostumes.albums.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>{t('已用 {used} / {limit} MB', { used: mb(fanCostumes.bytes), limit: mb(MAX_PRIVATE_MEDIA_BYTES) })}</span>
          {!safeMode && <>
            <Select value={selectedAlbum?.id ?? 'all'} onValueChange={setAlbum}>
              <SelectTrigger aria-label={t('筛选粉丝套装包')}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('全部套装包')}</SelectItem>
                {fanCostumes.albums.map(entry => <SelectItem key={entry.id} value={entry.id}>{t(entry.title)} ({entry.items.length})</SelectItem>)}
              </SelectContent>
            </Select>
            {selectedAlbum && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void removeAlbum()}>{t('移除此套装包')}</Button>}
          </>}
        </div>}
        {fanCostumes.failed && !fanCostumes.items.length && <p role="alert">{t('未能读取本地套装，可用 ZIP 重新导入。')}</p>}
        {fanCostumes.ready && !fanCostumes.failed && !fanCostumes.items.length && <div className="mt-2 space-y-1">
          <p className="font-medium text-foreground">{FAN_COSTUME_CLAIM}</p>
          <p>{t('选择「导入套装 ZIP」，选中压缩包即可导入，无需解压。')}</p>
        </div>}
      </div>}
      {library === 'custom' ? <CustomReferenceGrid title={label} {...customCostumes} selectedId={recipe.costume?.id}
        itemName={costumeName} toggle={toggleCostume} onRemoved={(id) => { if (recipe.costume?.id === id) setCostume(null) }} />
        : <CostumeCatalog key={library + (library === 'fan' ? selectedAlbum?.id ?? '' : '')} fanItems={library === 'fan' ? fanItems : undefined} />}
    </>
  )
}

const T8_DESIGN_CATEGORY = 't8-design'

function CostumeCatalog({ fanItems }: { fanItems?: CostumeItem[] }) {
  const { data: builtinCostumes } = useSuspenseQuery(costumesQuery)
  const costumes = fanItems ?? builtinCostumes
  const { recipe, toggleCostume, safeMode, requestUnlockNsfw } = useStudio()

  const [source, setSource] = useState('all')
  const [view, setView] = useState({ itemId: '', id: 'front' })
  const [category, setCategory] = useState('')
  const [kind, setKind] = useState('全部')
  const [tag, setTag] = useState('all')
  const [latest, setLatest] = useState(true)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(60)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)

  const activeCategory = safeMode && category && isNsfwCostumeCategory(category) ? '' : category

  const baseCostumes = useMemo(
    () => costumes.filter((x) => (source === 'all' || costumeSourceId(x) === source) && (kind === '全部' || (x.一级分类 || '现实') === kind) && (!safeMode || !isNsfwCostume(x))),
    [costumes, safeMode, kind, source]
  )
  const hiddenNsfwCount = costumes.filter((x) => (source === 'all' || costumeSourceId(x) === source) && (kind === '全部' || (x.一级分类 || '现实') === kind) && isNsfwCostume(x)).length
  const t8DesignCostumes = useMemo(() => baseCostumes.filter((item) => costumeSourceId(item) === 'system'), [baseCostumes])
  const categoryCostumes = useMemo(() => {
    if (activeCategory === T8_DESIGN_CATEGORY) return t8DesignCostumes
    return activeCategory ? baseCostumes.filter((item) => item.分类 === activeCategory) : baseCostumes
  }, [activeCategory, baseCostumes, t8DesignCostumes])
  const activeTag = tag === 'all' || categoryCostumes.some((item) => item.标签?.includes(tag)) ? tag : 'all'

  const selectCategory = (value: string) => {
    setCategory(value)
    setTag('all')
    setShown(60)
    setViewerIndex(null)
  }

  const categories = useMemo(
    () => [...new Set(baseCostumes.map((x) => x.分类))],
    [baseCostumes]
  )

  const allTags = useMemo(() => [...new Set(categoryCostumes.flatMap((item) => item.标签 || []))], [categoryCostumes])

  const q = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    const hits = categoryCostumes.filter((item) => {
      if (activeTag !== 'all' && !(item.标签 || []).includes(activeTag)) return false
      if (q && !`${item.id} ${item.服装名称} ${item.关键词} ${item.检索} ${costumeSourceId(item) === 'system' ? 'T8原创' : ''} ${localSearchText([costumeName(item), item.分类, ...(item.标签 || [])])}`.toLowerCase().includes(q)) return false
      return true
    })
    return latest ? sortCatalogByDate(hits, (item) => item.catalogAddedOn) : hits
  }, [categoryCostumes, activeTag, q, latest])

  const viewedItem = viewerIndex !== null ? filtered[viewerIndex] : null
  const [fullView, setFullView] = useState<CostumeItem | null>(null)
  const picking = useRef(0)
  const safe = useRef(safeMode)
  useLayoutEffect(() => { safe.current = safeMode; if (safeMode) picking.current++ }, [safeMode])
  useEffect(() => () => { picking.current++ }, [])
  useEffect(() => {
    if (viewedItem?.source !== 'fan') return
    let current = true
    void fanFullCostume(viewedItem).then(item => { if (current) setFullView(item) },
      () => { if (current) toast.error(t('无法读取服装高清原图，请重新导入套装包。')) })
    return () => { current = false }
  }, [viewedItem])
  const inspected = viewedItem?.source === 'fan' && fullView?.id === viewedItem.id ? fullView : viewedItem
  const currentItem = inspected ? selectCostumeView(inspected, view.itemId === inspected.id ? view.id
    : recipe.costume?.id === inspected.id ? recipe.costume.selectedView : 'front') : null

  function pickCostume(item: CostumeItem) {
    const revision = ++picking.current
    if (item.source !== 'fan' || item.原图 || recipe.costume?.id === item.id) { toggleCostume(item); return }
    void fanFullCostume(item).then(full => {
      if (revision === picking.current && !safe.current) toggleCostume(full)
    }, () => toast.error(t('无法读取服装高清原图，请重新导入套装包。')))
  }

  useEffect(() => {
    if (viewerIndex === null || !filtered.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setViewerIndex((viewerIndex + 1) % filtered.length)
      } else if (e.key === 'ArrowLeft') {
        setViewerIndex((viewerIndex - 1 + filtered.length) % filtered.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewerIndex, filtered.length])

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2" aria-label={t('服装一级分类')}>
        <div className="flex flex-wrap gap-2">
          {['全部', '现实', '二次元'].map((value) => (
            <Button key={value} variant={kind === value ? 'default' : 'outline'} aria-pressed={kind === value} onClick={() => {
              setKind(value); setCategory(''); setTag('all'); setShown(60); setViewerIndex(null)
            }}>{value === '全部' ? t('全部') : term(value)}</Button>
          ))}
          <CatalogOrder latest={latest} onChange={(value) => { setLatest(value); setViewerIndex(null); setShown(60) }} />
        </div>
        {!fanItems && <Select value={source} onValueChange={(value) => { setSource(value); setCategory(''); setTag('all'); setShown(60); setViewerIndex(null) }}>
          <SelectTrigger aria-label={t('服装来源')} className="w-56"><SelectValue placeholder={t('全部来源')} /></SelectTrigger>
          <SelectContent><SelectItem value="all">{t('全部来源')}</SelectItem>{COSTUME_SOURCES.map((entry) => <SelectItem key={entry.id} value={entry.id}>{t(entry.label)}</SelectItem>)}</SelectContent>
        </Select>}
      </div>

      {!fanItems && <div className="space-y-1 text-xs text-muted-foreground">
        {COSTUME_SOURCES.filter((entry) => (source === 'all' || source === entry.id) && (kind === '全部' || (['gia-anime', 'charadb'].includes(entry.id) ? '二次元' : '现实') === kind)).map((entry) => <p key={entry.id}>{entry.url ? <a href={entry.url} target="_blank" rel="noopener noreferrer" className="underline">{t(entry.label)}</a> : t(entry.label)}{t('：')}{t(entry.notice)}</p>)}
      </div>}
      {/* 分类筛选药丸 */}
      <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:pb-0">
        <button
          type="button"
          aria-pressed={activeCategory === ''}
          onClick={() => selectCategory('')}
          className={cn(
            'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            activeCategory === '' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
          )}
        >
          {t('全部穿搭')} ({baseCostumes.length})
        </button>
        {t8DesignCostumes.length > 0 && (
          <button
            type="button"
            aria-pressed={activeCategory === T8_DESIGN_CATEGORY}
            onClick={() => selectCategory(T8_DESIGN_CATEGORY)}
            className={cn(
              'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
              activeCategory === T8_DESIGN_CATEGORY ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
            )}
          >
            {t('T8设计款')} ({t8DesignCostumes.length})
          </button>
        )}
        {categories.map((c) => {
          const cnt = baseCostumes.filter((x) => x.分类 === c).length
          const isNsfw = isNsfwCostumeCategory(c)
          return (
            <button
              key={c}
              type="button"
              aria-pressed={activeCategory === c}
              onClick={() => selectCategory(c)}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeCategory === c ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {term(c)} ({cnt}){isNsfw ? ' · 18+' : ''}
            </button>
          )
        })}
        {safeMode && hiddenNsfwCount > 0 && (
          <button
            type="button"
            onClick={() =>
              requestUnlockNsfw(() => {
                setCategory('')
                setTag('all')
                setShown(60)
              })
            }
            className="shrink-0 rounded-full border border-dashed border-rose-500/40 bg-rose-500/5 px-3.5 py-1.5 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
          >
            🔒 {t('解锁 18+ 敏感服装')} ({hiddenNsfwCount})
          </button>
        )}
      </div>

      {/* 搜索与单品筛选栏 */}
      <div className="grid gap-3 rounded-[22px] bg-muted p-4 @xl/main:grid-cols-2 @3xl/main:grid-cols-[minmax(0,1fr)_220px_auto]">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setShown(60)
            }}
            placeholder={t('搜索服装款式、颜色、材质、英文词条 (如 denim, lace, 针织, 迷你裙)…')}
            className="bg-background pl-9"
          />
        </div>

        <Select
          value={activeTag}
          onValueChange={(v) => {
            setTag(v)
            setShown(60)
          }}
        >
          <SelectTrigger className="w-full bg-background">
            <SelectValue placeholder={t('单品/颜色标签')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('全部单品与颜色标签')}</SelectItem>
            {allTags.map((tag) => (
              <SelectItem key={tag} value={tag}>
                {term(tag)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={() => {
            setCategory('')
            setTag('all')
            setQuery('')
            setKind('全部')
            setLatest(true)
            setSource('all')
            setShown(60)
          }}
        >
          <RotateCcwIcon className="size-3.5" />
          {t('重置')}
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={t('没有找到匹配的服装穿搭')} description={t('试试更换搜索词或切换分类')} />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filtered.slice(0, shown).map((item, idx) => {
            const picked = recipe.costume?.id === item.id
            const card = picked && item.views ? selectCostumeView(item, recipe.costume?.selectedView) : item
            return (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-[20px] bg-muted p-2 transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <CostumeThumbnail key={card.缩略图} item={card} onOpen={() => {
                  setView({ itemId: card.id, id: card.selectedView ?? 'front' })
                  setViewerIndex(idx)
                }} picked={picked} onToggle={() => pickCostume(card)} />

                <div className="flex flex-1 flex-col justify-between px-1.5 pt-2.5 pb-1">
                  <div>
                    <div className="line-clamp-2 text-xs leading-snug font-semibold">{costumeName(item)}</div>
                    <div className="mt-1 text-[11px] text-muted-foreground">{t(costumeSourceId(item) === 'system' ? 'T8原创' : item.来源 || 'ギア · 现实服装')}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {(item.标签 || []).slice(0, 5).map((tag) => (
                        <span key={tag} className="rounded bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {term(tag)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="mt-2 truncate font-mono text-[10px] text-muted-foreground">{item.关键词}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {shown < filtered.length && (
        <div className="flex justify-center pt-2">
          <Button variant="outline" onClick={() => setShown((s) => s + 60)}>
            {t('加载更多（剩余 {n} 套）', { n: filtered.length - shown })}
          </Button>
        </div>
      )}

      {/* 服装详情弹窗 */}
      <Dialog open={viewerIndex !== null} onOpenChange={(o) => !o && setViewerIndex(null)}>
        <DialogContent className="max-h-[90dvh] w-[95vw] max-w-4xl overflow-y-auto p-0 sm:max-w-4xl">
          {currentItem && viewerIndex !== null && (() => {
            const picked = recipe.costume?.id === currentItem.id && (recipe.costume.selectedView || 'front') === (currentItem.selectedView || 'front')
            return (
              <div className="grid md:grid-cols-[1fr_320px]">
                <div className="relative flex max-h-[78dvh] min-h-[min(380px,65dvh)] items-center justify-center bg-muted/60 p-4">
                  <ZoomViewport imageUrl={referenceImageUrl(currentItem.预览图 || currentItem.原图 || currentItem.缩略图)} alt={costumeName(currentItem)} className="min-h-0 h-[58dvh]" />
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t('上一张图片')} className="absolute top-1/2 left-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                    onClick={() => setViewerIndex((viewerIndex - 1 + filtered.length) % filtered.length)}
                  >
                    <ChevronLeftIcon className="size-4" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t('下一张图片')} className="absolute top-1/2 right-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                    onClick={() => setViewerIndex((viewerIndex + 1) % filtered.length)}
                  >
                    <ChevronRightIcon className="size-4" />
                  </Button>
                </div>

                <div className="flex flex-col justify-between gap-4 border-t p-5 md:border-t-0 md:border-l">
                  <div className="space-y-4">
                    <DialogHeader>
                      <div className="flex items-center gap-2">
                        <Badge>{term(currentItem.分类)}</Badge>
                        <Badge variant="outline">{currentItem.id}</Badge>
                      </div>
                      <DialogTitle className="mt-2 text-base leading-snug">{costumeName(currentItem)}</DialogTitle>
                      <p className="text-xs text-muted-foreground">{t('来源：')}{t(costumeSourceId(currentItem) === 'system' ? 'T8原创' : currentItem.来源 || 'ギア（@giaaibusi）')}</p>
                      {currentItem.source === 'shisei' && <div className="space-y-2 text-xs text-muted-foreground">
                        <p>{t('Shisei / wquguru · CC0 · AI 生成服装参考，并非专业复原。')}</p>
                        <div className="flex flex-wrap gap-x-3 gap-y-2" aria-label={t('Shisei 来源与许可')}>
                          <a className="underline" href={SHISEI_SOURCE_URLS.repository} target="_blank" rel="noopener noreferrer">{t('原仓库')}</a>
                          <a className="underline" href={SHISEI_SOURCE_URLS.catalog} target="_blank" rel="noopener noreferrer">{t('条目目录（{id}，固定版本）', { id: currentItem.id.replace('shisei-', '') })}</a>
                          <a className="underline" href={SHISEI_SOURCE_URLS.license} target="_blank" rel="noopener noreferrer">{t('图片许可证（CC0）')}</a>
                        </div>
                      </div>}
                      {currentItem.source === 'charadb' && <a className="text-xs underline" href={CHARADB_NOTICE_URL} target="_blank" rel="noopener noreferrer">{t('图片仅作参考，禁止真人、未成年人及再分发；查看原作者条件')}</a>}
                    </DialogHeader>

                    {currentItem.views && <div className="flex flex-wrap gap-2" aria-label={t('服装视角')}>{currentItem.views.map((entry) => <Button key={entry.id} variant={currentItem.selectedView === entry.id ? 'default' : 'outline'} aria-pressed={currentItem.selectedView === entry.id} onClick={() => setView({ itemId: currentItem.id, id: entry.id })}>{term(entry.label)}</Button>)}</div>}
                    <div>
                      <div className="mb-1.5 text-xs font-medium text-muted-foreground">{t('中文单品与色彩标签')}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {(currentItem.标签 || []).map((tag) => (
                          <Badge key={tag} variant="secondary" className="text-xs">
                            {term(tag)}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-muted-foreground">
                        <span>{t('英文 Prompt 词条')}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(currentItem.关键词)
                            toast.success(t('已复制英文服装 Prompt'))
                          }}
                          className="flex items-center gap-1 text-primary hover:underline"
                        >
                          <CopyIcon className="size-3" />
                          {t('复制')}
                        </button>
                      </div>
                      <div className="rounded-xl bg-muted p-2.5 font-mono text-xs leading-relaxed">
                        {currentItem.关键词}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <Button onClick={() => pickCostume(currentItem)} variant={picked ? 'secondary' : 'default'}>
                      {picked ? <CheckIcon className="size-4" /> : <PlusIcon className="size-4" />}
                      {picked ? t('已在角色配方中（点击移除）') : t('加入角色配方')}
                    </Button>
                    {currentItem.原图 && <div className="grid grid-cols-2 gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <a href={referenceImageUrl(currentItem.原图)} download={['charadb', 'gia-anime'].includes(currentItem.source || '') ? undefined : `${currentItem.id}.webp`} target={['charadb', 'gia-anime'].includes(currentItem.source || '') ? '_blank' : undefined} rel="noopener noreferrer">
                          <DownloadIcon className="size-3.5" />
                          {['charadb', 'gia-anime'].includes(currentItem.source || '') ? t('前往来源原图') : t('下载高清原图')}
                        </a>
                      </Button>
                      <Button variant="outline" size="sm" asChild>
                        <a href={currentItem.source === 'shisei' ? referenceImageUrl(currentItem.原图) : currentItem.来源地址 || referenceImageUrl(currentItem.原图)} target="_blank" rel="noopener noreferrer">
                          <ExternalLinkIcon className="size-3.5" />
                          {['charadb', 'gia-anime'].includes(currentItem.source || '') ? t('原作者站点') : t('新窗口原图')}
                        </a>
                      </Button>
                    </div>}
                  </div>
                </div>
              </div>
            )
          })()}
        </DialogContent>
      </Dialog>
    </>
  )
}
