import { useQuery } from '@tanstack/react-query'
import { CheckIcon, ImageIcon, ImagesIcon, LoaderCircleIcon, PersonStandingIcon, SearchIcon, ShirtIcon, StarIcon, UserRoundIcon } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { costumesQuery, isNsfwCostume, isNsfwPose, portraitsQuery, posesQuery } from '@/api/gallery'
import { EmptyState } from '@/components/common/EmptyState'
import { ReferenceLibrarySwitcher } from '@/components/common/CustomReferenceLibrary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { costumeName, portraitStyle, portraitTitle, poseName, t, term, useLang } from '@/i18n'
import { LATEST_GALLERY_ORDER, newestCatalogEntries } from '@/lib/galleryRecency'
import { FAN_COSTUME_CLAIM, FAN_COSTUME_LABEL } from '@/lib/fanCostumePack'
import { fanFullCostume } from '@/lib/fanPackStorage'
import { toast } from '@/lib/notifications'
import { selectCostumeView } from '@/lib/costumeSources'
import { CUSTOM_REFERENCE_SECTIONS, type ReferenceKind, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { assetIsPrivate } from '@/lib/manualPrivacy'
import { REFERENCE_STARS_LIMIT, StarCapacityError, resolveShortcuts, shortcutKey, type ShortcutMode, type ShortcutSource } from '@/lib/referenceShortcuts'
import { useStudio } from '@/store/studioStore'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

const SLOTS = [
  { kind: 'portrait', label: '人像', icon: UserRoundIcon },
  { kind: 'costume', label: '服装', icon: ShirtIcon },
  { kind: 'pose', label: '姿势', icon: PersonStandingIcon },
] as const
const PAGE_SIZE = 36

type GalleryFilter = { query: string; category: string; order: 'catalog' | typeof LATEST_GALLERY_ORDER }
type GallerySource = ShortcutSource
type GalleryFilterKey = `${ReferenceKind}:${GallerySource | ShortcutMode}`
const DEFAULT_FILTER: GalleryFilter = { query: '', category: 'all', order: 'catalog' }

type Entry = (
  | { kind: 'portrait'; item: PortraitItem }
  | { kind: 'costume'; item: CostumeItem }
  | { kind: 'pose'; item: PoseItem }
) & { source: GallerySource; title: string; detail: string; category: string; thumbnail: string; search: string }

export function ReferenceGalleryPicker({ disabled, openSlot, onOpenSlot, onGenerate, canGenerate, serial, sequence }: {
  disabled?: boolean
  openSlot: ReferenceKind | null
  onOpenSlot: (slot: ReferenceKind | null) => void
  onGenerate?: () => void
  canGenerate?: boolean
  serial?: boolean
  sequence?: { count: number; add: (pose: PoseItem) => boolean }
}) {
  const { recipe } = useStudio()
  const [loadingCostume, setLoadingCostume] = useState(false)
  const slot = openSlot ?? 'portrait'
  const [sources, setSources] = useState<Record<ReferenceKind, GallerySource>>({ portrait: 'builtin', costume: 'builtin', pose: 'builtin' })
  const [filters, setFilters] = useState<Partial<Record<GalleryFilterKey, GalleryFilter>>>({})
  const [modes, setModes] = useState<Record<ReferenceKind, ShortcutMode>>({ portrait: 'browse', costume: 'browse', pose: 'browse' })
  const source = sources[slot]
  const mode = modes[slot]
  const filterKey: GalleryFilterKey = `${slot}:${mode === 'browse' ? source : mode}`
  const selected = SLOTS.filter(({ kind }) => recipe[kind]).length
  return (
    <Dialog open={openSlot !== null} onOpenChange={(open) => {
      onOpenSlot(open ? (SLOTS.find(({ kind }) => !recipe[kind])?.kind ?? 'portrait') : null)
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" disabled={disabled}>
          <ImagesIcon className="size-3.5" />{t('从图库选择')}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[min(92dvh,50rem)] flex-col gap-0 overflow-y-auto rounded-2xl p-0 sm:max-w-[min(66rem,calc(100%-2rem))]">
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-4 pr-12 sm:px-6 sm:pr-14">
          <div className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary sm:grid">
            <ImagesIcon className="size-5" />
          </div>
          <div className="min-w-0">
            <DialogTitle className="text-base">{t(sequence ? '从图库加入姿势' : '从图库选择')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">{t(sequence ? '点击姿势会加入队列，不会替换当前配方。' : '点击图片填入对应的配方槽位。')}</DialogDescription>
          </div>
        </div>
        <Tabs.Root value={slot} onValueChange={(value) => onOpenSlot(value as ReferenceKind)} className="flex min-h-56 flex-1 flex-col">
          <Tabs.List aria-label={t('素材类型')} className="mx-4 mt-3 grid shrink-0 grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:mx-6">
            {SLOTS.filter(entry => !sequence || entry.kind === 'pose').map(({ kind, label, icon: Icon }) => (
              <Tabs.Trigger key={kind} value={kind}
                className="flex min-h-9 min-w-0 items-center justify-center gap-1.5 rounded-lg px-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs sm:text-sm">
                <Icon className="size-4 shrink-0" />
                {t(label)}
                {recipe[kind] && <CheckIcon aria-hidden="true" className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content key={slot} value={slot} className="flex min-h-0 flex-1 flex-col overflow-y-auto outline-none">
            <GalleryPanel slot={slot} source={source} mode={mode} filter={filters[filterKey] ?? DEFAULT_FILTER} addPose={sequence?.add}
              onLoading={setLoadingCostume} disabled={disabled || !openSlot}
              onMode={next => setModes(previous => ({ ...previous, [slot]: next }))}
              onSource={next => setSources(previous => ({ ...previous, [slot]: next }))}
              onFilter={patch => setFilters(previous => ({ ...previous, [filterKey]: { ...(previous[filterKey] ?? DEFAULT_FILTER), ...patch } }))} />
          </Tabs.Content>
        </Tabs.Root>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/35 px-4 py-3 sm:px-6">
          <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">{loadingCostume ? t('正在加载图库…') : sequence ? t('已加入 {n} 个姿势', { n: sequence.count }) : t('已选参考 {n}/3', { n: selected })}</span>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <DialogClose asChild><Button type="button" size="sm" variant="outline" disabled={loadingCostume} className="min-w-16">{t('完成')}</Button></DialogClose>
            {onGenerate && !sequence && <DialogClose asChild><Button type="button" size="sm" disabled={loadingCostume || disabled || !canGenerate} onClick={onGenerate}>
              {t(serial ? '完成并开始循环' : '完成并生成')}
            </Button></DialogClose>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function GalleryPanel({ slot, source, mode, filter, onMode, onSource, onFilter, addPose, onLoading, disabled }: {
  onLoading: (loading: boolean) => void
  disabled: boolean
  addPose?: (pose: PoseItem) => boolean
  slot: ReferenceKind
  source: GallerySource
  mode: ShortcutMode
  onMode: (mode: ShortcutMode) => void
  filter: GalleryFilter
  onSource: (source: GallerySource) => void
  onFilter: (patch: Partial<GalleryFilter>) => void
}) {
  const { recipe, shortcuts, safeMode, privacyMarks,privacyReady,poseDepthMode, customFaces, customCostumes, customPoses, fanCostumes, setPortrait, setCostume, setPose } = useStudio()
  const lang = useLang()
  const browse = mode === 'browse'
  const custom = browse && source === 'custom'
  const fan = browse && source === 'fan'
  const { query, category: savedCategory, order } = filter
  const [shown, setShown] = useState(PAGE_SIZE)
  const scroll = useRef<HTMLDivElement>(null)
  const portraits = useQuery({ ...portraitsQuery, enabled: slot === 'portrait' && !custom })
  const costumes = useQuery({ ...costumesQuery, enabled: slot === 'costume' && !custom && !fan })
  const poses = useQuery({ ...posesQuery, enabled: slot === 'pose' && !custom })
  const remote = { portrait: portraits, costume: costumes, pose: poses }[slot]
  const local = { portrait: customFaces, costume: customCostumes, pose: customPoses }[slot]
  const entries = useMemo<Entry[]>(() => {
    if (!privacyReady) return []
    const canSee=(item:{id:string})=>!safeMode || !assetIsPrivate(item,privacyMarks)
    function from<T>(builtin: readonly T[], saved: readonly T[], supporter: readonly T[] = []): [T, GallerySource][] {
      const values: [GallerySource, readonly T[]][] = [['builtin',builtin],['custom',saved],['fan',supporter]]
      return values.flatMap(([key, items]) => (!browse || source === key) ? items.map(item => [item, key]) : [])
    }
    if (slot === 'portrait') return from(portraits.data ?? [],customFaces.items).filter(([item]) => canSee(item)).map(([item, fromSource]) => ({
      kind: 'portrait', source: fromSource, item, title: portraitTitle(item), detail: item.发长 ? term(item.发长) : '',
      category: item.发长, thumbnail: item.缩略图, search: item.检索 + ' ' + portraitStyle(item),
    }))
    if (slot === 'costume') return from(costumes.data ?? [],customCostumes.items,fanCostumes.items)
      .filter(([item, fromSource]) => (!safeMode || (!isNsfwCostume(item) && fromSource !== 'fan')) && canSee(item))
      .map(([item, fromSource]) => ({
        kind: 'costume', source: fromSource, item, title: costumeName(item), detail: fromSource === 'custom' ? '' : term(item.分类),
        category: item.分类, thumbnail: item.缩略图, search: [item.关键词, item.来源, ...(item.标签 || []).map(term)].filter(Boolean).join(' '),
      }))
    return from(poses.data?.groups.flatMap(group => group.order) ?? [],customPoses.items).filter(([item]) => (!safeMode || !isNsfwPose(item)) && canSee(item))
      .map(([item, fromSource]) => ({
        kind: 'pose', source: fromSource, item, title: poseName(item), detail: [item.姿势编号, item.角度 && term(item.角度)].filter(Boolean).join(' · '),
        category: item.分类, thumbnail: poseThumbPath(item, poseDepthMode), search: [item.检索, item.体系, term(item.体系)].join(' '),
      }))
  }, [slot, browse, source, fanCostumes.items, customFaces.items, customCostumes.items, customPoses.items, portraits.data, costumes.data, poses.data, safeMode, poseDepthMode,privacyMarks,privacyReady])

  const categories = useMemo(() => !browse || custom ? [] : [...new Set(entries.map((entry) => entry.category).filter(Boolean))], [entries, browse, custom])
  const category = categories.includes(savedCategory) ? savedCategory : 'all'
  const filtersActive = query.length > 0 || category !== 'all' || (browse && !custom && order !== 'catalog')
  const normalized = query.normalize('NFKC').trim().toLocaleLowerCase(lang)
  const activity = shortcuts.data[slot]
  const stars = new Set(activity.starred.map(shortcutKey))
  const matches = useMemo(() => {
    const words = normalized.split(/\s+/).filter(Boolean)
    const filtered = entries.filter(entry => {
      if (category !== 'all' && entry.category !== category) return false
      if (!words.length) return true
      const text = [entry.title, entry.detail, entry.search, entry.category, entry.item.id]
        .join(' ').normalize('NFKC').toLocaleLowerCase(lang)
      return words.every(word => text.includes(word))
    })
    if (mode !== 'browse') return resolveShortcuts(filtered, activity[mode], entryRef)
    return !custom && order === LATEST_GALLERY_ORDER ? newestCatalogEntries(filtered) : filtered
  }, [entries, category, lang, normalized, mode, activity, custom, order])
  // A shortcut list may combine three sources. An unrelated source failure must
  // not hide working cards, or be presented as an empty favorites list.
  const needed = (key: GallerySource) => mode === 'browse' ? source === key : activity[mode].some(ref => ref.source === key)
  const wantBuiltin = needed('builtin')
  const wantLocal = needed('custom')
  const wantFan = slot === 'costume' && !safeMode && needed('fan')
  const readError = !browse && shortcuts.error
  const waiting = (wantBuiltin && remote.isPending) || (wantLocal && !local.ready && !local.error) ||
    (wantFan && !fanCostumes.ready)
  const pending = !privacyReady || (!browse && !shortcuts.ready && !readError) || (!matches.length && waiting && !readError)
  const failed = readError ? t('无法读取最近使用和星标。') : wantLocal && local.error ? local.error :
    wantFan && fanCostumes.failed ? t('未能读取本地套装，可用 ZIP 重新导入。') :
    wantBuiltin && remote.isError ? t('图库加载失败') : ''
  const retry = readError ? shortcuts.refresh : wantLocal && local.error ? local.retry :
    wantFan && fanCostumes.failed ? fanCostumes.retry : remote.refetch

  const revision = useRef(0)
  const writing = useRef(new Set<string>())
  async function changeStar(entry: Entry) {
    const ref = entryRef(entry)
    const key = shortcutKey(ref)
    if (writing.current.has(key)) return
    const view = revision.current
    writing.current.add(key)
    try {
      const desired = !stars.has(key)
      try {
        await shortcuts.update(slot, 'starred', ref, desired)
      } catch (error) {
        if (!(error instanceof StarCapacityError)) throw error
        if (revision.current !== view) return
        if (window.confirm(t('每类最多 {n} 个星标。要用当前素材替换最早添加的星标吗？', { n: REFERENCE_STARS_LIMIT }))) {
          await shortcuts.update(slot, 'starred', ref, true, error.oldest)
        }
      }
    } catch {
      toast.error(t('无法保存星标。'))
    } finally {
      writing.current.delete(key)
    }
  }

  function resetScroll() {
    setShown(PAGE_SIZE)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  // A high-resolution pack read can finish after dismissal, a tab switch or
  // a privacy change. Invalidate it on the commit, before any late callback.
  useLayoutEffect(() => () => {
    revision.current++
    onLoading(false)
  }, [onLoading, disabled, source, mode, safeMode, privacyReady, privacyMarks, recipe.costume, fanCostumes.items])

  function sameSelection(entry: Entry) {
    const current = recipe[entry.kind]
    if (!current || current.id !== entry.item.id || addPose) return false
    const origin = current.source === 'upload' ? 'custom' : current.source === 'fan' ? 'fan' : 'builtin'
    return origin === entry.source && (entry.kind !== 'pose' || !!recipe.pose?.useDepth === (entry.source !== 'custom' && poseDepthMode))
  }

  function pick(entry: Entry) {
    if (disabled || !privacyReady) return
    const selection = ++revision.current
    onLoading(false)
    // Re-selecting an active portrait must not erase its auxiliary views.
    if (sameSelection(entry)) return
    if (entry.kind === 'portrait') setPortrait(entry.item)
    else if (entry.kind === 'costume') {
      if (entry.item.source !== 'fan') setCostume(selectCostumeView(entry.item))
      else if (!safeMode) {
        onLoading(true)
        void fanFullCostume(entry.item).then(full => {
          if (selection !== revision.current) return
          onLoading(false)
          setCostume(selectCostumeView(full))
        }, () => {
          if (selection !== revision.current) return
          onLoading(false)
          toast.error(t('无法读取服装高清原图，请重新导入套装包。'))
        })
      }
    } else {
      const useDepth = entry.item.source !== 'upload' && poseDepthMode
      if (addPose) {
        if (!addPose({ ...entry.item, useDepth })) return
        void shortcuts.update('pose','recent',entryRef(entry)).catch(() => {})
      }
      else setPose({ ...entry.item, useDepth })
    }
  }

  return <>
    <div role="group" aria-label={t('素材快捷筛选')} className="flex shrink-0 flex-wrap gap-1 px-4 pt-3 sm:px-6">
      {([['browse','浏览图库'],['recent','最近用过'],['starred','我的星标']] as const).map(([key,label]) =>
        <Button type="button" key={key} size="sm" variant={mode === key ? 'secondary' : 'ghost'} aria-pressed={mode === key}
          onClick={() => { onMode(key); resetScroll() }}>{t(label)}</Button>)}
    </div>
    <div className="grid min-w-0 shrink-0 gap-2 px-4 py-3 sm:px-6 lg:flex lg:items-center">
      {browse && <ReferenceLibrarySwitcher custom={custom} count={local.items.length} label={t(CUSTOM_REFERENCE_SECTIONS[slot])} onChange={(value) => {
        onSource(value ? 'custom' : 'builtin')
        resetScroll()
      }} extra={slot === 'costume' ? { label: t(FAN_COSTUME_LABEL), count: fanCostumes.items.length, active: fan, onClick: () => {
        onSource('fan'); resetScroll()
      } } : undefined} />}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="relative min-w-32 flex-1">
          <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" value={query} aria-label={t('搜索图库')} placeholder={t('搜索图库')}
            onChange={(event) => { onFilter({ query: event.target.value }); resetScroll() }} />
        </div>
        {categories.length > 0 && (
          <Select value={category} onValueChange={(value) => { onFilter({ category: value }); resetScroll() }}>
            <SelectTrigger aria-label={t('筛选分类')} className="max-w-[42%] shrink-0 sm:max-w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('全部分类')}</SelectItem>
              {categories.map((value) => <SelectItem key={value} value={value}>{term(value)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {browse && !custom && <Select value={order} onValueChange={(value) => {
          onFilter({ order: value === LATEST_GALLERY_ORDER ? LATEST_GALLERY_ORDER : 'catalog' })
          resetScroll()
        }}>
          <SelectTrigger aria-label={t('图库排序')} className="shrink-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="catalog">{t('默认顺序')}</SelectItem>
            <SelectItem value={LATEST_GALLERY_ORDER}>{t('最新')}</SelectItem>
          </SelectContent>
        </Select>}
        {filtersActive && <Button type="button" variant="ghost" size="sm" onClick={() => {
          onFilter(DEFAULT_FILTER)
          resetScroll()
        }}>{t('清除筛选')}</Button>}
      </div>
    </div>
    <div ref={scroll} className="min-h-44 flex-1 overflow-y-auto border-t bg-muted/20 px-4 pt-4 pb-5 sm:px-6">
      {failed && <div className="flex flex-wrap items-center justify-center gap-2 py-4 text-sm">
        <p role="alert">{failed}</p>
        <Button variant="outline" size="sm" onClick={() => void retry()}>{t('重试')}</Button>
      </div>}
      {pending ? <p role="status" className="flex justify-center gap-2 py-12 text-sm text-muted-foreground">
        <LoaderCircleIcon className="size-4 animate-spin" />{t('正在加载图库…')}
      </p> : failed && (readError || !matches.length) ? null : matches.length === 0 ? (
        <div className="space-y-2">
          <EmptyState icon={ImagesIcon} title={query.trim() ? t('没有找到匹配的素材') : mode === 'recent' ? t('暂无最近使用的素材') : mode === 'starred' ? t('暂无可见的星标素材') : custom ? t('暂无自定义素材') : t('没有找到匹配的素材')} />
          {fan && fanCostumes.ready && !fanCostumes.failed && !fanCostumes.items.length &&
            <p className="text-center text-sm font-medium">{FAN_COSTUME_CLAIM}</p>}
          {!custom && safeMode && slot !== 'portrait' && <p className="text-center text-xs text-muted-foreground">{t('安全模式会隐藏部分素材。可在页头查看当前设置。')}</p>}
        </div>
      ) : <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {matches.slice(0, shown).map((entry) => <GalleryCard key={shortcutKey(entryRef(entry))} entry={entry}
            selected={sameSelection(entry)} onPick={() => pick(entry)}
            starred={stars.has(shortcutKey(entryRef(entry)))} starReady={shortcuts.ready}
            toggleStar={() => void changeStar(entry)} />)}
        </div>
        {shown < matches.length && <div className="mt-4 flex justify-center">
          <Button size="sm" variant="outline" onClick={() => setShown((previous) => previous + PAGE_SIZE)}>{t('加载更多')}</Button>
        </div>}
      </>}
    </div>
  </>
}

function entryRef(entry: Entry) { return { id: entry.item.id, source: entry.source } }

function GalleryCard({ entry, selected, onPick, starred, starReady, toggleStar }: {
  entry: Entry; selected: boolean; onPick: () => void; starred: boolean; starReady: boolean; toggleStar: () => void
}) {
  return (
    <div className="relative min-w-0">
    <button type="button" aria-pressed={selected} title={entry.title} onClick={onPick}
      className={cn('group h-full w-full min-w-0 overflow-hidden rounded-xl border bg-card text-left outline-none transition hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary ring-1 ring-primary' : 'border-border/80')}>
      <div className="relative grid aspect-4/5 place-items-center overflow-hidden bg-muted">
        <ImageIcon aria-hidden="true" className="absolute size-5 text-muted-foreground/60" />
        <img src={referenceImageUrl(entry.thumbnail)} alt="" loading="lazy" decoding="async"
          onLoad={(event) => { event.currentTarget.hidden = false }}
          onError={(event) => { event.currentTarget.hidden = true }}
          className={cn('relative size-full bg-muted', entry.kind === 'portrait' ? 'object-cover' : 'object-contain')} />
        {selected && <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <CheckIcon aria-hidden="true" className="size-4" />
        </span>}
      </div>
      <div className="space-y-0.5 px-2.5 py-2">
        <p className="truncate text-xs font-medium">{entry.title}</p>
        {entry.detail && <p className="truncate text-[11px] text-muted-foreground">{entry.detail}</p>}
      </div>
    </button>
    {starReady && <Button type="button" size="icon-sm" variant="outline" aria-pressed={starred}
      aria-label={t(starred ? '取消星标：{name}' : '星标：{name}', { name: entry.title })}
      title={t(starred ? '取消星标' : '星标')} onClick={event => { if (event.detail < 2) toggleStar() }}
      className="absolute top-2 left-2 shadow-xs">
      <StarIcon aria-hidden="true" className={starred ? 'fill-amber-400 text-amber-600' : ''} />
    </Button>}
    </div>
  )
}
