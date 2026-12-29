import { PoseReview,ChangedPose } from '@/components/common/PoseReview'
import { poseFormatLabel,recordSkipped } from '@/lib/poseReview'
import { PoseAlternatives } from '@/components/common/PoseAlternatives'
import { galleryMatcher } from '@/lib/gallerySearch'
import { Pose3DEntry } from '@/components/studio/Pose3DEditor'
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
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { setPoseSkip } from '@/lib/poseSkips'
import { assetIsPrivate } from '@/lib/manualPrivacy'
import { toast } from '@/lib/notifications'
import { ANGLES, buildPoseGroups, isNsfwPose, isNsfwPoseSystem, isT8Pose, posesQuery } from '@/api/gallery'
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
import { CUSTOM_REFERENCE_SECTIONS, poseImagePath, poseThumbPath } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import type { PoseGroup, PoseItem } from '@/types/gallery'
import { useLang, poseName, t, term } from '@/i18n'

export const Route = createFileRoute('/poses')({
  staticData: { title: '动作姿势库' },
  loader: ({ context }) => context.queryClient.ensureQueryData(posesQuery),
  pendingComponent: () => <Skeleton className="h-[540px] rounded-[22px]" />,
  component: PosesPage,
})

function PosesPage() {
  const [custom, setCustom] = useState(false)
  const { recipe, customPoses, togglePose, setPose } = useStudio()
  const label = t(CUSTOM_REFERENCE_SECTIONS.pose)
  return (
    <>
      <PageHeader title={t('动作姿势库')}
        actions={<><Pose3DEntry /><CustomReferenceUpload label={t('上传姿势')} ready={customPoses.ready} upload={customPoses.upload} onOpen={() => setCustom(true)} /></>} />
      <ReferenceLibrarySwitcher custom={custom} count={customPoses.items.length} label={label} onChange={setCustom} />
      {custom ? <CustomReferenceGrid title={label} {...customPoses} selectedId={recipe.pose?.id}
        itemName={poseName} renderAction={item => item.pose3dSceneId ? <Pose3DEntry initial={item} label={t('编辑此姿势')} /> : null} toggle={togglePose} onRemoved={(id) => { if (recipe.pose?.id === id) setPose(null) }} /> : <BuiltInPoses />}
    </>
  )
}

function BuiltInPoses() {
  const { data: catalog } = useSuspenseQuery(posesQuery)
  const { recipe, togglePose, privacyReady, privacyMarks, safeMode, requestUnlockNsfw, poseDepthMode, setPoseDepthMode } = useStudio()

  const data=useMemo(()=>{
    if(!safeMode&&privacyReady)return catalog
    const visible=privacyReady?catalog.items.filter(item=>!assetIsPrivate(item,privacyMarks)):[]
    return visible.length===catalog.items.length?catalog:{...catalog,...buildPoseGroups(visible)}
  },[catalog,privacyReady,privacyMarks,safeMode])

  const [showSkipped, setShowSkipped] = useState(false)
  const skipped = data.skippedViews.filter(item => privacyReady && (!safeMode ||
    (!isNsfwPose(item) && !assetIsPrivate(item, privacyMarks))))
  const [t8Only, setT8Only] = useState(false)
  const [line, setLine] = useState('')
  const [category, setCategory] = useState('all')
  const [angle, setAngle] = useState('')
  const [viewMode, setViewMode] = useState<'group' | 'single'>('group')
  const [latest, setLatest] = useState(true)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const shown = page * (viewMode === 'single' ? 96 : 60)
  const [hoverAngles, setHoverAngles] = useState<Record<string, string>>({})
  const [dimensions,setDimensions]=useState<{url:string;width:number;height:number}>()
  const [viewerState, setViewer] = useState<{ groupIndex: number; item: PoseItem } | null>(null)

  function skipView(item: PoseItem, skip: boolean) {
    try {
      setPoseSkip(item, skip)
      void recordSkipped(item,poseDepthMode,skip)
      setViewer(null)
      setHoverAngles({})
      toast.success(t(skip ? '已跳过此视角，其他视角仍可用。' : '已恢复此视角。'))
    } catch { toast.error(t('无法保存跳过设置，请检查本机存储。')) }
  }

  const activeLine = safeMode && line && isNsfwPoseSystem(line) ? '' : line

  const baseItems = useMemo(
    () => (safeMode ? data.items.filter((x) => !isNsfwPose(x)) : data.items),
    [data.items, safeMode]
  )
  const baseGroups = useMemo(
    () => (safeMode ? data.groups.filter((g) => !isNsfwPose(g)) : data.groups),
    [data.groups, safeMode]
  )
  const visibleLines = useMemo(
    () => (safeMode ? data.lines.filter((l) => !isNsfwPoseSystem(l)) : data.lines),
    [data.lines, safeMode]
  )
  const hiddenNsfwCount = data.items.length - baseItems.length

  const categories = useMemo(() => {
    const filtered = baseItems.filter((x) => (!activeLine || x.体系 === activeLine) && (!t8Only || isT8Pose(x)))
    return [...new Set(filtered.map((x) => x.分类).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [baseItems, activeLine, t8Only])

  const lang = useLang()
  const q = useMemo(() => galleryMatcher(query, lang), [query, lang])

  const inScope = useMemo(() => baseItems.filter((it) => {
      if (t8Only && !isT8Pose(it)) return false
      if (activeLine && it.体系 !== activeLine) return false
      if (category !== 'all' && it.分类 !== category) return false
      if (angle && it.角度 !== angle) return false
      return true
    }), [baseItems, activeLine, category, angle, t8Only])
  const filteredSingles = useMemo(() => {
    const hits = inScope.filter(q)
    return latest ? sortCatalogByDate(hits, (item) => item.catalogAddedOn) : hits
  }, [inScope, q, latest])

  // The thumbnail, quick-add button and viewer must start on the same matching pose.
  const matched = useMemo(() => new Set(filteredSingles.map(item => item.id)), [filteredSingles])
  const filteredGroups = useMemo(() => {
    const hits = baseGroups.filter(group => group.items.some(item => matched.has(item.id)))
    return latest ? sortCatalogByDate(hits, (g) => g.items.map((item) => item.catalogAddedOn ?? '').sort().at(-1)) : hits
  }, [baseGroups, latest, matched])

  const viewer = viewerState && filteredGroups[viewerState.groupIndex]?.items.some(item => item.id === viewerState.item.id) ? viewerState : null
  const resetFilters = () => {
    setLine('')
    setCategory('all')
    setAngle('')
    setT8Only(false)
    setLatest(true)
    setQuery('')
    setHoverAngles({})
    setPage(1)
  }

  // Keyboard navigation in dialog
  useEffect(() => {
    if (!viewer) return
    const onKey = (e: KeyboardEvent) => {
      const grp = filteredGroups[viewer.groupIndex]
      if (!grp) return
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const dir = e.key === 'ArrowRight' ? 1 : -1
        const idx = grp.order.findIndex((x) => x.id === viewer.item.id)
        const nextItem = grp.order[(idx + dir + grp.order.length) % grp.order.length]
        if (nextItem) setViewer({ groupIndex: viewer.groupIndex, item: nextItem })
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const dir = e.key === 'ArrowDown' ? 1 : -1
        const nextIdx = viewer.groupIndex + dir
        if (nextIdx >= 0 && nextIdx < filteredGroups.length) {
          const nextGrp = filteredGroups[nextIdx]
          const sameAngle = nextGrp.angles[viewer.item.角度]
          const nextItem = sameAngle && matched.has(sameAngle.id) ? sameAngle : nextGrp.order.find(item => matched.has(item.id))!
          setViewer({ groupIndex: nextIdx, item: nextItem })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewer, filteredGroups, matched])

  const getActiveGroupItem = (group: PoseGroup): PoseItem => {
    const hovered = group.angles[hoverAngles[group.key]]
    if (hovered && matched.has(hovered.id)) return hovered
    return group.order.find(item => item.id === recipe.pose?.id && matched.has(item.id))
      ?? group.order.find(item => matched.has(item.id))!
  }

  const totalCount = viewMode === 'group' ? filteredGroups.length : filteredSingles.length

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
            {/* 素体白模 / 深度图 切换 */}
            <div className="inline-flex items-center rounded-lg border border-border/70 bg-muted p-0.5">
              <button
                type="button"
                onClick={() => setPoseDepthMode(false)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  !poseDepthMode
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('素体白模')}
              </button>
              <button
                type="button"
                onClick={() => setPoseDepthMode(true)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  poseDepthMode
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {t('深度图 (Depth)')}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant={viewMode === 'group' ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  setViewMode('group')
                  setPage(1)
                }}
              >
                {t('分组')}
              </Button>
              <Button
                variant={viewMode === 'single' ? 'default' : 'outline'}
                size="sm"
                onClick={() => {
                  setViewMode('single')
                  setPage(1)
                }}
              >
                {t('单张')}
              </Button>
            </div>
            <Button size="sm" variant="outline" aria-label={t('管理跳过的视角')} onClick={() => setShowSkipped(true)}>
              {t('已跳过')} ({skipped.length})
            </Button>
            <Dialog open={showSkipped} onOpenChange={setShowSkipped}>
              <DialogContent className="max-h-[85dvh] overflow-y-auto">
                <DialogHeader><DialogTitle>{t('管理跳过的视角')}</DialogTitle></DialogHeader>
                <p className="text-sm text-muted-foreground">{t('从大图预览跳过单个视角。白模与深度图一起跳过，随机和排表也会避开；已提交的任务不受影响。')}</p>
                {!skipped.length && <p className="text-sm">{t('当前没有可恢复的视角。')}</p>}
                {skipped.map(item => <div key={item.id} className="flex items-center gap-3">
                  <img loading="lazy" width="48" alt="" src={'/'+poseThumbPath(item, poseDepthMode)} />
                  <span className="flex-1 text-sm">{item.姿势编号} · {poseName(item)} · {term(item.角度)}<ChangedPose item={item}/></span>
                  <Button size="sm" variant="outline" onClick={()=>skipView(item,false)}>{t('恢复此视角')}</Button>
                </div>)}
              </DialogContent>
            </Dialog>
            <CatalogOrder latest={latest} onChange={(value) => { setLatest(value); setViewer(null); setPage(1) }} />
      </div>

      {/* 体系切换药丸 */}
      <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:pb-0">
        <button
          type="button"
          onClick={() => {
            setT8Only(false)
            setLine('')
            setCategory('all')
            setPage(1)
          }}
          className={cn(
            'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            !t8Only && activeLine === '' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
          )}
        >
          {t('全部')} ({baseItems.length})
        </button>
        <button type="button" aria-pressed={t8Only}
          onClick={() => { setT8Only(!t8Only); setLine(''); setCategory('all'); setViewer(null); setPage(1) }}
          className={cn('shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            t8Only ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}>
          {t('T8原创')} ({baseItems.filter(isT8Pose).length})
        </button>
        {visibleLines.map((l) => {
          const cnt = data.items.filter((x) => x.体系 === l).length
          const isNsfw = isNsfwPoseSystem(l)
          return (
            <button
              key={l}
              type="button"
              onClick={() => {
                setLine(l)
                setCategory('all')
                setPage(1)
              }}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeLine === l ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {term(l)} ({cnt}){isNsfw ? ' · 18+' : ''}
            </button>
          )
        })}
        {safeMode && hiddenNsfwCount > 0 && (
          <button
            type="button"
            onClick={() =>
              requestUnlockNsfw(() => {
                setLine('全身单人・性感系')
                setCategory('all')
                setPage(1)
              })
            }
            className="shrink-0 rounded-full border border-dashed border-rose-500/40 bg-rose-500/5 px-3.5 py-1.5 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
          >
            🔒 {t('解锁 18+ 性感/双人系')} ({hiddenNsfwCount})
          </button>
        )}
      </div>

      {/* 搜索与筛选面板 */}
      <div className="grid gap-3 rounded-[22px] bg-muted p-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-[minmax(0,1fr)_200px_minmax(0,auto)_auto]">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(1)
            }}
            placeholder={t('搜索姿势名称、编号 (如 P001)、分类或 ID…')}
            className="bg-background pl-9"
          />
        </div>

        <Select
          value={category}
          onValueChange={(v) => {
            setCategory(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-full bg-background">
            <SelectValue placeholder={t('动作分类')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('全部动作分类')}</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c} value={c}>
                {term(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-background p-1">
          {['', ...ANGLES].map((a) => (
            <button
              key={a || 'all'}
              type="button"
              aria-pressed={angle === a}
              onClick={() => {
                setAngle(a)
                setHoverAngles({})
                setPage(1)
              }}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition',
                angle === a ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {a ? term(a) : t('全部视角')}
            </button>
          ))}
        </div>

        <Button variant="ghost" size="sm" onClick={resetFilters} className="h-9">
          <RotateCcwIcon className="size-3.5" />
          {t('重置')}
        </Button>
      </div>

      {/* 列表区 */}
      {totalCount === 0 ? (
        <div>
          <PoseAlternatives value={query} choose={text=>{setQuery(text);setPage(1);setHoverAngles({})}}
            count={match=>{
              const ids=new Set(inScope.filter(match).map(item=>item.id))
              return viewMode==='single'?ids.size:baseGroups.filter(g=>g.items.some(x=>ids.has(x.id))).length
            }}/>
          <EmptyState title={t('没有找到匹配的姿势')} description={t('试试更换搜索词或重置筛选条件')} />
        </div>
      ) : viewMode === 'group' ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filteredGroups.slice(0, shown).map((group, gIdx) => {
            const item = getActiveGroupItem(group)
            const picked = recipe.pose?.id === item.id && Boolean(recipe.pose.useDepth) === poseDepthMode
            return (
              <div
                key={group.key}
                className="group flex flex-col overflow-hidden rounded-[20px] bg-muted p-2 transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div
                  onClick={() => setViewer({ groupIndex: gIdx, item })}
                  className="relative aspect-3/4 cursor-zoom-in overflow-hidden rounded-2xl bg-background"
                >
                  <img
                    src={`/${poseThumbPath(item, poseDepthMode)}`}
                    alt={`${poseName(group)} · ${term(item.角度)}`}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                    <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {group.number}
                    </span>
                    <span className="rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-900 shadow-xs">
                      {term(item.角度)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      togglePose(item)
                    }}
                    className={cn(
                      'absolute bottom-2 left-2 flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow transition',
                      picked ? 'bg-emerald-600' : 'bg-black/75 hover:bg-primary'
                    )}
                  >
                    {picked ? <CheckIcon className="size-3" /> : <PlusIcon className="size-3" />}
                    {picked ? t('已选') : t('加入配方')}
                  </button>
                </div>

                <div className="px-1.5 pt-2.5 pb-1.5">
                  <div className="line-clamp-2 min-h-[36px] text-xs leading-snug font-semibold">{poseName(group)}</div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="truncate">{term(group.system)}</span>
                    <span className="shrink-0 font-medium text-foreground/80">{term(group.category)}</span>
                  </div>
                </div>

                {/* 5 角度缩略图切换条 */}
                <div className="mt-auto grid grid-cols-5 gap-1 pt-1">
                  {ANGLES.map((ang) => {
                    const angItem = group.angles[ang]
                    if (!angItem) return <div key={ang} />
                    const isCurrent = angItem.id === item.id
                    return (
                      <button
                        key={ang}
                        type="button"
                        aria-pressed={isCurrent}
                        disabled={!matched.has(angItem.id)}
                        onMouseEnter={() => setHoverAngles((prev) => ({ ...prev, [group.key]: ang }))}
                        onClick={() => setHoverAngles((prev) => ({ ...prev, [group.key]: ang }))}
                        className={cn(
                          'overflow-hidden rounded-lg border p-0.5 transition disabled:opacity-30',
                          isCurrent ? 'border-primary bg-background' : 'border-transparent opacity-75 hover:opacity-100'
                        )}
                      >
                        <img
                          src={`/${poseThumbPath(angItem, poseDepthMode)}`}
                          alt={term(ang)}
                          loading="lazy"
                          className="aspect-square w-full rounded-md object-cover"
                        />
                        <span className="mt-0.5 block text-center text-[9px] text-muted-foreground">{term(ang)}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {filteredSingles.slice(0, shown).map((item) => {
            const picked = recipe.pose?.id === item.id && Boolean(recipe.pose.useDepth) === poseDepthMode
            const gIdx = filteredGroups.findIndex((g) => g.items.some((x) => x.id === item.id))
            return (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-[20px] bg-muted p-2 transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div
                  onClick={() => setViewer({ groupIndex: Math.max(0, gIdx), item })}
                  className="relative aspect-3/4 cursor-zoom-in overflow-hidden rounded-2xl bg-background"
                >
                  <img
                    src={`/${poseThumbPath(item, poseDepthMode)}`}
                    alt={poseName(item)}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                    <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {item.姿势编号}
                    </span>
                    <span className="rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-900">
                      {term(item.角度)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      togglePose(item)
                    }}
                    className={cn(
                      'absolute bottom-2 left-2 flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow transition',
                      picked ? 'bg-emerald-600' : 'bg-black/75 hover:bg-primary'
                    )}
                  >
                    {picked ? <CheckIcon className="size-3" /> : <PlusIcon className="size-3" />}
                    {picked ? t('已选') : t('加入配方')}
                  </button>
                </div>
                <div className="px-1.5 pt-2 pb-1">
                  <div className="line-clamp-2 text-xs font-semibold">{poseName(item)}</div>
                  <div className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{item.id}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {shown < totalCount && (
        <div className="flex justify-center pt-2">
          <Button variant="outline" onClick={() => setPage(current => current + 1)}>
            {t('加载更多（剩余 {n} {unit}）', { n: totalCount - shown, unit: viewMode === 'group' ? t('组') : t('张') })}
          </Button>
        </div>
      )}

      {/* 高清大图预览弹窗 */}
      <Dialog open={Boolean(viewer)} onOpenChange={(o) => !o && setViewer(null)}>
        <DialogContent className="max-h-[90dvh] w-[95vw] max-w-4xl overflow-y-auto p-0 sm:max-w-4xl">
          {viewer && (() => {
            const grp = filteredGroups[viewer.groupIndex]
            const it = viewer.item
            const picked = recipe.pose?.id === it.id && Boolean(recipe.pose?.useDepth) === poseDepthMode
            const activeImgPath = poseImagePath(it, poseDepthMode)
            return (
              <div className="grid md:grid-cols-[1fr_300px]">
                <div className="relative flex max-h-[78dvh] min-h-[min(360px,65dvh)] items-center justify-center bg-muted/60 p-4">
                  <ZoomViewport imageUrl={`/${activeImgPath}`} alt={poseName(it)} className="min-h-0 h-[58dvh]"
                    onImageReady={(url,width,height)=>setDimensions(url&&width&&height?{url,width,height}:undefined)}/>
                  {grp && grp.order.length > 1 && (
                    <>
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label={t('上一张图片')} className="absolute top-1/2 left-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                        onClick={() => {
                          const idx = grp.order.findIndex((x) => x.id === it.id)
                          const next = grp.order[(idx - 1 + grp.order.length) % grp.order.length]
                          setViewer({ groupIndex: viewer.groupIndex, item: next })
                        }}
                      >
                        <ChevronLeftIcon className="size-4" />
                      </Button>
                      <Button
                        variant="secondary"
                        size="icon"
                        aria-label={t('下一张图片')} className="absolute top-1/2 right-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                        onClick={() => {
                          const idx = grp.order.findIndex((x) => x.id === it.id)
                          const next = grp.order[(idx + 1) % grp.order.length]
                          setViewer({ groupIndex: viewer.groupIndex, item: next })
                        }}
                      >
                        <ChevronRightIcon className="size-4" />
                      </Button>
                    </>
                  )}
                </div>

                <div className="flex flex-col justify-between gap-4 border-t p-5 md:border-t-0 md:border-l">
                  <div className="space-y-4">
                    <DialogHeader>
                      <div className="flex flex-wrap items-center gap-2 md:pr-9">
                        <Badge>{it.姿势编号}</Badge>
                        <Badge variant="outline">{term(it.角度)}</Badge>
                        <div className="ml-auto inline-flex items-center rounded-md border bg-muted p-0.5">
                          <button
                            type="button"
                            onClick={() => setPoseDepthMode(false)}
                            className={cn(
                              'rounded px-2 py-0.5 text-[11px] font-medium transition',
                              !poseDepthMode ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground'
                            )}
                          >
                            {t('白模')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPoseDepthMode(true)}
                            className={cn(
                              'rounded px-2 py-0.5 text-[11px] font-medium transition',
                              poseDepthMode ? 'bg-primary text-primary-foreground shadow-2xs' : 'text-muted-foreground'
                            )}
                          >
                            {t('深度图')}
                          </button>
                        </div>
                      </div>
                      <DialogTitle className="mt-2 text-lg leading-snug">{poseName(it)}</DialogTitle>
                    </DialogHeader>

                    <div className="flex items-center justify-between rounded-lg bg-muted px-2.5 py-1.5 font-mono text-xs">
                      <span className="truncate">{it.id}</span>
                      <button
                        type="button"
                        aria-label={t('复制姿势 ID')}
                        onClick={async() => {
                          try{await navigator.clipboard.writeText(it.id);toast.success(t('已复制姿势 ID'))}
                          catch{toast.error(t('未能复制，请手动选择信息。'))}
                        }}
                        className="ml-2 shrink-0 text-primary hover:underline"
                      >
                        <CopyIcon className="size-3.5" />
                      </button>
                    </div>

                    {grp && (
                      <div>
                        <div className="mb-1.5 text-xs font-medium text-muted-foreground">{t('切换视角（← / →）')}</div>
                        <div className="grid grid-cols-5 gap-1.5">
                          {ANGLES.map((ang) => {
                            const angItem = grp.angles[ang]
                            if (!angItem) return null
                            return (
                              <button
                                key={ang}
                                type="button"
                                onClick={() => setViewer({ groupIndex: viewer.groupIndex, item: angItem })}
                                className={cn(
                                  'overflow-hidden rounded-lg border p-0.5',
                                  angItem.id === it.id ? 'border-primary bg-muted' : 'border-transparent opacity-70'
                                )}
                              >
                                <img src={`/${poseThumbPath(angItem, poseDepthMode)}`} alt={term(ang)} className="aspect-square w-full rounded object-cover" />
                                <span className="mt-0.5 block text-center text-[10px]">{term(ang)}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    <dl className="grid grid-cols-[68px_1fr] gap-y-1.5 text-xs">
                      <dt className="text-muted-foreground">{t('所属体系')}</dt>
                      <dd className="font-medium">{term(it.体系)}</dd>
                      <dt className="text-muted-foreground">{t('动作分类')}</dt>
                      <dd className="font-medium">{term(it.分类)}</dd>
                      <dt className="text-muted-foreground">{t('当前模式')}</dt>
                      <dd className="font-medium">{t(poseFormatLabel(it,poseDepthMode))}</dd>
                      <dt className="text-muted-foreground">{t('原图尺寸')}</dt>
                      <dd className="font-medium">{dimensions?.url==='/'+activeImgPath?dimensions.width+' × '+dimensions.height:'—'}</dd>
                    </dl>
                  </div>

                  <div className="flex flex-col gap-2">
                    <PoseReview key={activeImgPath} item={it} depth={poseDepthMode}/>
                    <Button size="sm" variant="outline" onClick={() => skipView(it,true)}>{t('跳过此视角')}</Button>
                    <Button onClick={() => togglePose(it)} variant={picked ? 'secondary' : 'default'}>
                      {picked ? <CheckIcon className="size-4" /> : <PlusIcon className="size-4" />}
                      {picked ? t('已在角色配方中（点击移除）') : t('加入角色配方（{mode}）', { mode: poseDepthMode ? t('深度图') : t('白模') })}
                    </Button>
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <a href={`/${activeImgPath}`} download={`${it.id}${poseDepthMode ? '_depth.webp' : '.png'}`}>
                          <DownloadIcon className="size-3.5" />
                          {poseDepthMode ? t('下载深度图') : t('下载 PNG')}
                        </a>
                      </Button>
                      <Button variant="outline" size="sm" asChild>
                        <a href={`/${activeImgPath}`} target="_blank" rel="noopener noreferrer">
                          <ExternalLinkIcon className="size-3.5" />
                          {t('新窗口原图')}
                        </a>
                      </Button>
                    </div>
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
