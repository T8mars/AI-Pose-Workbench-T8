import { useQuery } from '@tanstack/react-query'
import { CheckIcon, ImageIcon, ImagesIcon, LoaderCircleIcon, PersonStandingIcon, SearchIcon, ShirtIcon, UserRoundIcon } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { useMemo, useRef, useState } from 'react'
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
import { selectCostumeView } from '@/lib/costumeSources'
import { CUSTOM_REFERENCE_SECTIONS, type ReferenceKind, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

const SLOTS = [
  { kind: 'portrait', label: '人像', icon: UserRoundIcon },
  { kind: 'costume', label: '服装', icon: ShirtIcon },
  { kind: 'pose', label: '姿势', icon: PersonStandingIcon },
] as const
const PAGE_SIZE = 36

type GalleryFilter = { query: string; category: string; order: 'catalog' | typeof LATEST_GALLERY_ORDER }
type GallerySource = 'builtin' | 'custom' | 'fan'
type GalleryFilterKey = `${ReferenceKind}:${GallerySource}`
const DEFAULT_FILTER: GalleryFilter = { query: '', category: 'all', order: 'catalog' }

type Entry = (
  | { kind: 'portrait'; item: PortraitItem }
  | { kind: 'costume'; item: CostumeItem }
  | { kind: 'pose'; item: PoseItem }
) & { title: string; detail: string; category: string; thumbnail: string; search: string }

export function ReferenceGalleryPicker({ disabled, openSlot, onOpenSlot, onGenerate, canGenerate, serial, sequence }: {
  disabled?: boolean
  openSlot: ReferenceKind | null
  onOpenSlot: (slot: ReferenceKind | null) => void
  onGenerate?: () => void
  canGenerate?: boolean
  serial?: boolean
  sequence?: { count: number; add: (pose: PoseItem) => void }
}) {
  const { recipe } = useStudio()
  const slot = openSlot ?? 'portrait'
  const [sources, setSources] = useState<Record<ReferenceKind, GallerySource>>({ portrait: 'builtin', costume: 'builtin', pose: 'builtin' })
  const [filters, setFilters] = useState<Partial<Record<GalleryFilterKey, GalleryFilter>>>({})
  const source = sources[slot]
  const filterKey: GalleryFilterKey = `${slot}:${source}`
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
      <DialogContent className="flex h-[min(88dvh,50rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(66rem,calc(100%-2rem))]">
        <div className="flex shrink-0 items-center gap-3 border-b px-4 py-4 pr-12 sm:px-6 sm:pr-14">
          <div className="hidden size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary sm:grid">
            <ImagesIcon className="size-5" />
          </div>
          <div className="min-w-0">
            <DialogTitle className="text-base">{t(sequence ? '从图库加入姿势' : '从图库选择')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">{t(sequence ? '点击姿势会加入队列，不会替换当前配方。' : '点击图片填入对应的配方槽位。')}</DialogDescription>
          </div>
        </div>
        <Tabs.Root value={slot} onValueChange={(value) => onOpenSlot(value as ReferenceKind)} className="flex min-h-0 flex-1 flex-col">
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
          <Tabs.Content key={slot} value={slot} className="flex min-h-0 flex-1 flex-col outline-none">
            <GalleryPanel slot={slot} source={source} filter={filters[filterKey] ?? DEFAULT_FILTER} addPose={sequence?.add}
              onSource={next => setSources(previous => ({ ...previous, [slot]: next }))}
              onFilter={patch => setFilters(previous => ({ ...previous, [filterKey]: { ...(previous[filterKey] ?? DEFAULT_FILTER), ...patch } }))} />
          </Tabs.Content>
        </Tabs.Root>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t bg-muted/35 px-4 py-3 sm:px-6">
          <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">{sequence ? t('已加入 {n} 个姿势', { n: sequence.count }) : t('已选参考 {n}/3', { n: selected })}</span>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <DialogClose asChild><Button type="button" size="sm" variant="outline" className="min-w-16">{t('完成')}</Button></DialogClose>
            {onGenerate && !sequence && <DialogClose asChild><Button type="button" size="sm" disabled={!canGenerate} onClick={onGenerate}>
              {t(serial ? '完成并开始循环' : '完成并生成')}
            </Button></DialogClose>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function GalleryPanel({ slot, source, filter, onSource, onFilter, addPose }: {
  addPose?: (pose: PoseItem) => void
  slot: ReferenceKind
  source: GallerySource
  filter: GalleryFilter
  onSource: (source: GallerySource) => void
  onFilter: (patch: Partial<GalleryFilter>) => void
}) {
  const { recipe, safeMode, poseDepthMode, customFaces, customCostumes, customPoses, fanCostumes, setPortrait, setCostume, setPose } = useStudio()
  const lang = useLang()
  const custom = source === 'custom'
  const fan = source === 'fan'
  const { query, category: savedCategory, order } = filter
  const [shown, setShown] = useState(PAGE_SIZE)
  const scroll = useRef<HTMLDivElement>(null)
  const portraits = useQuery({ ...portraitsQuery, enabled: slot === 'portrait' && !custom })
  const costumes = useQuery({ ...costumesQuery, enabled: slot === 'costume' && !custom && !fan })
  const poses = useQuery({ ...posesQuery, enabled: slot === 'pose' && !custom })
  const remote = { portrait: portraits, costume: costumes, pose: poses }[slot]
  const local = { portrait: customFaces, costume: customCostumes, pose: customPoses }[slot]
  const entries = useMemo<Entry[]>(() => {
    if (slot === 'portrait') return (custom ? customFaces.items : portraits.data ?? []).map((item) => ({
      kind: 'portrait', item, title: portraitTitle(item), detail: item.发长 ? term(item.发长) : '',
      category: item.发长, thumbnail: item.缩略图, search: item.检索 + ' ' + portraitStyle(item),
    }))
    if (slot === 'costume') return (custom ? customCostumes.items : fan ? fanCostumes.items : costumes.data ?? []).filter((item) => !safeMode || !isNsfwCostume(item)).map((item) => ({
      kind: 'costume', item, title: costumeName(item), detail: custom ? '' : term(item.分类),
      category: item.分类, thumbnail: item.缩略图, search: [item.关键词, item.来源, ...(item.标签 || []).map(term)].filter(Boolean).join(' '),
    }))
    return (custom ? customPoses.items : poses.data?.groups.flatMap((group) => group.order) ?? []).filter((item) => !safeMode || !isNsfwPose(item)).map((item) => ({
      kind: 'pose', item, title: poseName(item), detail: [item.姿势编号, item.角度 && term(item.角度)].filter(Boolean).join(' · '),
      category: item.分类, thumbnail: poseThumbPath(item, poseDepthMode), search: [item.检索, item.体系, term(item.体系)].join(' '),
    }))
  }, [slot, custom, fan, fanCostumes.items, customFaces.items, customCostumes.items, customPoses.items, portraits.data, costumes.data, poses.data, safeMode, poseDepthMode])

  const categories = useMemo(() => custom ? [] : [...new Set(entries.map((entry) => entry.category).filter(Boolean))], [entries, custom])
  // A saved class may be hidden by Safe Mode or no longer exist. Never echo it in the selector.
  const category = categories.includes(savedCategory) ? savedCategory : 'all'
  const filtersActive = query.length > 0 || category !== 'all' || (!custom && order !== 'catalog')
  const normalized = query.trim().toLocaleLowerCase(lang)
  const matches = useMemo(() => {
    const filtered = entries.filter((entry) => (category === 'all' || entry.category === category) &&
      (!normalized || [entry.title, entry.detail, entry.search, entry.category, entry.item.id].join(' ').toLocaleLowerCase(lang).includes(normalized)))
    return !custom && order === LATEST_GALLERY_ORDER ? newestCatalogEntries(filtered) : filtered
  }, [entries, category, lang, normalized, custom, order])
  const pending = fan ? !fanCostumes.ready : custom ? !local.ready && !local.error : remote.isPending
  const failed = fan ? '' : custom ? local.error : remote.isError ? t('图库加载失败') : ''

  function resetScroll() {
    setShown(PAGE_SIZE)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  function pick(entry: Entry) {
    if (entry.kind === 'portrait') setPortrait(entry.item)
    else if (entry.kind === 'costume') {
      // Re-selecting a costume keeps any view the user has already chosen in the recipe.
      if (recipe.costume?.id !== entry.item.id) setCostume(selectCostumeView(entry.item))
    } else {
      const useDepth = entry.item.source !== 'upload' && (recipe.pose?.useDepth ?? poseDepthMode)
      if (addPose) addPose({ ...entry.item, useDepth })
      else setPose({ ...entry.item, useDepth })
    }
  }

  return <>
    <div className="grid shrink-0 gap-2 px-4 py-3 sm:flex sm:items-center sm:px-6">
      <ReferenceLibrarySwitcher custom={custom} count={local.items.length} label={t(CUSTOM_REFERENCE_SECTIONS[slot])} onChange={(value) => {
        onSource(value ? 'custom' : 'builtin')
        resetScroll()
      }} extra={slot === 'costume' ? { label: t(FAN_COSTUME_LABEL), count: fanCostumes.items.length, active: fan, onClick: () => {
        onSource('fan'); resetScroll()
      } } : undefined} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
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
        {!custom && <Select value={order} onValueChange={(value) => {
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
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t bg-muted/20 px-4 pt-4 pb-5 sm:px-6">
      {pending ? <p role="status" className="flex justify-center gap-2 py-12 text-sm text-muted-foreground">
        <LoaderCircleIcon className="size-4 animate-spin" />{t('正在加载图库…')}
      </p> : failed ? <div className="flex flex-col items-center gap-3 py-12 text-sm">
        <p role="alert">{failed}</p>
        {!custom && <Button variant="outline" size="sm" onClick={() => void remote.refetch()}>{t('重试')}</Button>}
      </div> : matches.length === 0 ? (
        <div className="space-y-2">
          <EmptyState icon={ImagesIcon} title={custom && !query.trim() ? t('暂无自定义素材') : t('没有找到匹配的素材')} />
          {fan && fanCostumes.ready && !fanCostumes.failed && !fanCostumes.items.length &&
            <p className="text-center text-sm font-medium">{FAN_COSTUME_CLAIM}</p>}
          {!custom && safeMode && slot !== 'portrait' && <p className="text-center text-xs text-muted-foreground">{t('安全模式会隐藏部分素材。可在页头查看当前设置。')}</p>}
        </div>
      ) : <>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {matches.slice(0, shown).map((entry) => <GalleryCard key={entry.item.id} entry={entry}
            selected={!addPose && recipe[slot]?.id === entry.item.id} onPick={() => pick(entry)} />)}
        </div>
        {shown < matches.length && <div className="mt-4 flex justify-center">
          <Button size="sm" variant="outline" onClick={() => setShown((previous) => previous + PAGE_SIZE)}>{t('加载更多')}</Button>
        </div>}
      </>}
    </div>
  </>
}

function GalleryCard({ entry, selected, onPick }: { entry: Entry; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={selected} title={entry.title} onClick={onPick}
      className={cn('group min-w-0 overflow-hidden rounded-xl border bg-card text-left outline-none transition hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary ring-1 ring-primary' : 'border-border/80')}>
      <div className="relative grid aspect-4/5 place-items-center overflow-hidden bg-muted">
        <ImageIcon aria-hidden="true" className="absolute size-5 text-muted-foreground/60" />
        <img src={referenceImageUrl(entry.thumbnail)} alt="" loading="lazy" decoding="async"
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
  )
}
