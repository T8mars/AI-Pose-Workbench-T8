import { ZoomViewport } from '@/components/common/ZoomViewport'
import { LockedReferenceHint } from '@/components/common/CustomReferenceLibrary'
import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FlameIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/lib/notifications'
import { isMaintainedPortrait, isT8Portrait, portraitsQuery } from '@/api/gallery'
import { CatalogOrder } from '@/components/common/CatalogOrder'
import { sortCatalogByDate } from '@/lib/galleryRecency'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import { CUSTOM_REFERENCE_SECTIONS, referenceImageUrl } from '@/lib/recipeImages'
import { localSearchText, portraitStyle, portraitTitle, t, term } from '@/i18n'

export const Route = createFileRoute('/portraits')({
  staticData: { title: '人像颜值库' },
  loader: ({ context }) => context.queryClient.ensureQueryData(portraitsQuery),
  pendingComponent: () => <Skeleton className="h-[540px] rounded-[22px]" />,
  component: PortraitsPage,
})

const HAIRS = ['短发', '中发', '中长发', '长发'] as const
const CUSTOM_FACE_SECTION = CUSTOM_REFERENCE_SECTIONS.portrait

function PortraitsPage() {
  const { data: portraits } = useSuspenseQuery(portraitsQuery)
  const { recipe, togglePortrait, setPortrait, customFaces, photoLocks, hydrated } = useStudio()
  const uploadRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadErrors, setUploadErrors] = useState<string[]>([])

  const [section, setSection] = useState<'' | '正脸参考' | '造型氛围' | 't8' | typeof CUSTOM_FACE_SECTION>('')
  const [hair, setHair] = useState('')
  const [styleName, setStyleName] = useState('all')
  const [onlyHot, setOnlyHot] = useState(false)
  const [latest, setLatest] = useState(true)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(60)
  const [viewerId, setViewerId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const selectedFace = recipe.portrait?.source === 'upload' ? recipe.portrait.id : undefined
  const latestFace = useRef({ selectedFace, setPortrait })
  useLayoutEffect(() => { latestFace.current = { selectedFace, setPortrait } }, [selectedFace, setPortrait])

  const styleOptions = useMemo(() => {
    const sub = portraits.filter((p) => (!section || (section === 't8' ? isT8Portrait(p) : p.分区 === section)) && (!hair || p.发长 === hair))
    return [...new Set(sub.map((p) => p.发型名称).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [portraits, section, hair])

  const q = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    const source = section === CUSTOM_FACE_SECTION ? customFaces.items : portraits
    const hits = source.filter((item) => {
      if (section === 't8' ? !isT8Portrait(item) : section && item.分区 !== section) return false
      if (hair && item.发长 !== hair) return false
      if (styleName !== 'all' && item.发型名称 !== styleName) return false
      if (onlyHot && !item.热门) return false
      if (q && !`${item.id} ${item.发型名称} ${item.标题} ${item.检索} ${isT8Portrait(item) ? 'T8原创' : ''} ${localSearchText([item.分区, item.发长, item.发型名称, item.标题])}`.toLowerCase().includes(q)) return false
      return true
    })
    return latest && section !== CUSTOM_FACE_SECTION ? sortCatalogByDate(hits, (item) => item.catalogAddedOn, (a, b) => Number(isMaintainedPortrait(b)) - Number(isMaintainedPortrait(a))) : hits
  }, [portraits, section, hair, styleName, onlyHot, q, customFaces.items, latest])

  // A peer tab can prepend or delete a face while this dialog is open.
  const index = viewerId === null ? -1 : filtered.findIndex(item => item.id === viewerId)
  const viewerIndex = index < 0 ? null : index
  const currentItem = viewerIndex !== null ? filtered[viewerIndex] : null
  const locked = photoLocks.portrait && !!selectedFace && selectedFace === currentItem?.id
  function setViewerIndex(next: number | null) {
    setViewerId(next === null ? null : filtered[next]?.id ?? null)
  }
  if (viewerIndex === null && viewerId !== null) setViewerId(null)

  function openCustomFaces() {
    setSection(CUSTOM_FACE_SECTION)
    setHair('')
    setStyleName('all')
    setOnlyHot(false)
    setQuery('')
    setShown(60)
  }

  async function uploadFaces(files: File[]) {
    if (!files.length || uploading) return
    openCustomFaces()
    setUploading(true)
    setUploadErrors([])
    try {
      const { count, skipped } = await customFaces.upload(files)
      setUploadErrors(skipped)
      if (count) toast.success(t('已添加 {n} 张自定义脸谱', { n: count }))
    } catch {
      toast.error(t('本地素材保存失败'))
    } finally { setUploading(false) }
  }

  useEffect(() => {
    if (viewerIndex === null || !filtered.length || deleting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setViewerId(filtered[(viewerIndex + 1) % filtered.length].id)
      } else if (e.key === 'ArrowLeft') {
        setViewerId(filtered[(viewerIndex - 1 + filtered.length) % filtered.length].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewerIndex, filtered, deleting])

  return (
    <>
      <PageHeader
        title={t('人像颜值库')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
          <input ref={uploadRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              void uploadFaces(files)
            }} />
          <Button variant="outline" size="sm" disabled={uploading || !customFaces.ready} onClick={() => uploadRef.current?.click()}>
            <UploadIcon className="size-3.5" />{uploading ? t('正在保存…') : t('上传脸谱')}
          </Button>
          <Button
            variant={onlyHot ? 'default' : 'outline'}
            aria-pressed={onlyHot}
            size="sm"
            onClick={() => {
              if (section === CUSTOM_FACE_SECTION) setSection('')
              setOnlyHot((v) => !v)
              setShown(60)
            }}
          >
            <FlameIcon className="size-3.5 text-orange-500" />
            {t('Top10 热门')}
          </Button>
          </div>
        }
      />

      {/* 分区与发长切换药丸 */}
      <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:pb-0">
        <button
          type="button"
          aria-pressed={!section && !hair && !onlyHot && styleName === 'all'}
          onClick={() => {
            setSection('')
            setHair('')
            setStyleName('all')
            setOnlyHot(false)
            setShown(60)
          }}
          className={cn(
            'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            !section && !hair && !onlyHot && styleName === 'all'
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:text-foreground'
          )}
        >
          {t('全部人像')} ({portraits.length})
        </button>
        <button type="button" aria-pressed={section === 't8'}
          onClick={() => { setSection(section === 't8' ? '' : 't8'); setStyleName('all'); setOnlyHot(false); setViewerIndex(null); setShown(60) }}
          className={cn('shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            section === 't8' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}>
          {t('T8原创')} ({portraits.filter(isT8Portrait).length})
        </button>
        {(['正脸参考', '造型氛围'] as const).map((sec) => {
          const cnt = portraits.filter((x) => x.分区 === sec).length
          return (
            <button
              key={sec}
              type="button"
              onClick={() => {
                setSection(section === sec ? '' : sec)
                setStyleName('all')
                setShown(60)
              }}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
                section === sec
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {term(sec)} ({cnt})
            </button>
          )
        })}
        <button type="button" aria-pressed={section === CUSTOM_FACE_SECTION} onClick={openCustomFaces}
          className={cn('shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
            section === CUSTOM_FACE_SECTION ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}>
          {t(CUSTOM_FACE_SECTION)} ({customFaces.items.length})
        </button>
        {HAIRS.map((h) => {
          const cnt = portraits.filter((x) => x.发长 === h).length
          return (
            <button
              key={h}
              type="button"
              onClick={() => {
                if (section === CUSTOM_FACE_SECTION) setSection('')
                setHair(hair === h ? '' : h)
                setStyleName('all')
                setShown(60)
              }}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
                hair === h ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'
              )}
            >
              {term(h)} ({cnt})
            </button>
          )
        })}
      </div>

      {section !== CUSTOM_FACE_SECTION && <CatalogOrder latest={latest} onChange={(value) => { setLatest(value); setViewerIndex(null); setShown(60) }} />}
      {/* 搜索与发型细分 */}
      {customFaces.error && <p role="alert" className="text-sm text-destructive">{t(customFaces.error)}</p>}
      {uploadErrors.length > 0 && <ul role="alert" className="max-h-32 overflow-auto text-sm text-destructive">{uploadErrors.map((message, index) => <li key={index}>{message}</li>)}</ul>}
      <div className={cn('grid gap-3 rounded-[22px] bg-muted p-4', section !== CUSTOM_FACE_SECTION && '@xl/main:grid-cols-2 @3xl/main:grid-cols-[minmax(0,1fr)_260px_auto]')}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setShown(60)
            }}
            placeholder={section === CUSTOM_FACE_SECTION ? t('搜索自定义脸谱') : t('搜索发型款式、发色或 ID（如：波波头、狼尾、空气刘海、挑染、韩式）…')}
            className="bg-background pl-9"
          />
        </div>

        {section !== CUSTOM_FACE_SECTION && <><Select
          value={styleName}
          onValueChange={(v) => {
            setStyleName(v)
            setShown(60)
          }}
        >
          <SelectTrigger className="w-full bg-background">
            <SelectValue placeholder={t('发型款式')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('全部')} · {t('发型款式')} ({styleOptions.length})</SelectItem>
            {styleOptions.map((s) => (
              <SelectItem key={s} value={s}>
                {term(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={() => {
            setSection('')
            setHair('')
            setStyleName('all')
            setLatest(true)
            setOnlyHot(false)
            setQuery('')
            setShown(60)
          }}
        >
          <RotateCcwIcon className="size-3.5" />
          {t('重置')}
        </Button></>}
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={section === CUSTOM_FACE_SECTION && !query ? t('暂无自定义脸谱') : t('没有找到匹配的人像参考')}
          description={section === CUSTOM_FACE_SECTION ? t('可上传自己的参考图，保存在当前浏览器。') : t('试试更换发型关键词或重置筛选')} />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {filtered.slice(0, shown).map((item, idx) => {
            const picked = recipe.portrait?.id === item.id
            return (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-[20px] bg-muted p-2 transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div
                  onClick={() => setViewerIndex(idx)}
                  className="relative aspect-4/5 cursor-zoom-in overflow-hidden rounded-2xl bg-background"
                >
                  <img
                    src={referenceImageUrl(item.缩略图)}
                    alt={portraitTitle(item)}
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1">
                    <span className="rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {item.source === 'upload' ? t(CUSTOM_FACE_SECTION) : term(item.分区)}
                    </span>
                    {item.发长 && <span className="rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-900">
                      {term(item.发长)}
                    </span>}
                  </div>
                  {item.热门 && (
                    <span className="absolute right-2 bottom-2 rounded-md bg-orange-500/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      🔥 Top10
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      togglePortrait(item)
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

                <div className="px-1.5 pt-2.5 pb-1">
                  <div className="line-clamp-2 min-h-[34px] break-all text-xs leading-snug font-semibold">{item.source ? portraitTitle(item) : portraitStyle(item)}</div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                    <span className="min-w-0 truncate">{item.id}</span>
                    <span className="shrink-0">{item.source ? t('本地素材') : 'CC0'}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {shown < filtered.length && (
        <div className="flex justify-center pt-2">
          <Button variant="outline" onClick={() => setShown((s) => s + 60)}>
            {t('加载更多（剩余 {n} 张）', { n: filtered.length - shown })}
          </Button>
        </div>
      )}

      {/* 人像大图弹窗 */}
      <Dialog open={viewerIndex !== null} onOpenChange={(o) => !o && !deleting && setViewerIndex(null)}>
        <DialogContent className="max-h-[90dvh] w-[95vw] max-w-4xl overflow-y-auto p-0 sm:max-w-4xl">
          {currentItem && viewerIndex !== null && (() => {
            const picked = recipe.portrait?.id === currentItem.id
            return (
              <div className="grid md:grid-cols-[1fr_320px]">
                <div className="relative flex max-h-[78dvh] min-h-[min(380px,65dvh)] items-center justify-center bg-muted/60 p-4">
                  <ZoomViewport imageUrl={referenceImageUrl(currentItem.原图)} alt={portraitTitle(currentItem)} className="min-h-0 h-[58dvh]" />
                  <Button
                    variant="secondary"
                    size="icon"
                    disabled={deleting} aria-label={t('上一张图片')} className="absolute top-1/2 left-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                    onClick={() => setViewerIndex((viewerIndex - 1 + filtered.length) % filtered.length)}
                  >
                    <ChevronLeftIcon className="size-4" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    disabled={deleting} aria-label={t('下一张图片')} className="absolute top-1/2 right-3 min-h-11 min-w-11 -translate-y-1/2 rounded-full shadow"
                    onClick={() => setViewerIndex((viewerIndex + 1) % filtered.length)}
                  >
                    <ChevronRightIcon className="size-4" />
                  </Button>
                </div>

                <div className="flex flex-col justify-between gap-4 border-t p-5 md:border-t-0 md:border-l">
                  <div className="space-y-4">
                    <DialogHeader>
                      <div className="flex items-center gap-2">
                        <Badge>{currentItem.source === 'upload' ? t(CUSTOM_FACE_SECTION) : term(currentItem.分区)}</Badge>
                        {currentItem.发长 && <Badge variant="outline">{term(currentItem.发长)}</Badge>}
                        {currentItem.热门 && <Badge variant="secondary">🔥 Top10</Badge>}
                      </div>
                      <DialogTitle className="mt-2 text-base leading-snug">{portraitTitle(currentItem)}</DialogTitle>
                    </DialogHeader>

                    <div className="flex items-center justify-between rounded-lg bg-muted px-2.5 py-1.5 font-mono text-xs">
                      <span className="truncate">{currentItem.id}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(currentItem.id)
                          toast.success(t('已复制人像 ID'))
                        }}
                        className="ml-2 shrink-0 text-primary hover:underline"
                      >
                        <CopyIcon className="size-3.5" />
                      </button>
                    </div>

                    <dl className="grid grid-cols-[72px_1fr] gap-y-1.5 text-xs">
                      <dt className="text-muted-foreground">{t('发型款式')}</dt>
                      <dd className="font-medium">{portraitStyle(currentItem)}</dd>
                      <dt className="text-muted-foreground">{t('原图尺寸')}</dt>
                      <dd className="font-medium">
                        {currentItem.宽} × {currentItem.高}
                      </dd>
                      {currentItem.source ? <>
                        <dt className="text-muted-foreground">{t('素材来源')}</dt>
                        <dd className="font-medium">{t('本地素材')}</dd>
                      </> : <>
                        <dt className="text-muted-foreground">{t('授权协议')}</dt>
                        <dd className="font-medium text-emerald-600 dark:text-emerald-400">{t('CC0 1.0 公共领域（可商用）')}</dd>
                      </>}
                    </dl>
                  </div>

                  <div className="flex flex-col gap-2">
                    <Button disabled={deleting} onClick={() => togglePortrait(currentItem)} variant={picked ? 'secondary' : 'default'}>
                      {picked ? <CheckIcon className="size-4" /> : <PlusIcon className="size-4" />}
                      {picked ? t('已在角色配方中（点击移除）') : t('加入角色配方')}
                    </Button>
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <a href={referenceImageUrl(currentItem.原图)} download={`${currentItem.id}.${currentItem.原图.match(/^data:image\/(\w+)/)?.[1] || 'webp'}`}>
                          <DownloadIcon className="size-3.5" />
                          {t('下载高清原图')}
                        </a>
                      </Button>
                      <Button variant="outline" size="sm" asChild>
                        <a href={referenceImageUrl(currentItem.原图)} target="_blank" rel="noopener noreferrer">
                          <ExternalLinkIcon className="size-3.5" />
                          {t('新窗口原图')}
                        </a>
                      </Button>
                    </div>
                    {locked && <LockedReferenceHint />}
                    {currentItem.source === 'upload' && <Button variant="outline" size="sm" disabled={!hydrated || locked || deleting} onClick={() => {
                      if (locked || deleting || !window.confirm(t('确定删除这张自定义脸谱？'))) return
                      setDeleting(true)
                      void customFaces.remove(currentItem.id).then(() => {
                        if (latestFace.current.selectedFace === currentItem.id) latestFace.current.setPortrait(null)
                        setViewerIndex(null)
                      }).catch(() => toast.error(t('删除失败'))).finally(() => setDeleting(false))
                    }}><Trash2Icon />{t('删除脸谱')}</Button>}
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
