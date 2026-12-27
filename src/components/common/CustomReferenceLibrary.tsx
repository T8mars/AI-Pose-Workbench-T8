import { ImportSimilarity } from './ImportSimilarity'
import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { assetIsPrivate } from '@/lib/manualPrivacy'
import { useStudio } from '@/store/studioStore'
import { useLayoutEffect, useRef, useState } from 'react'
import { CheckIcon, DownloadIcon, PlusIcon, SearchIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import type { ReferencePreview } from '@/lib/referenceImport'
import { surveyText } from '@/lib/photoSurveyLabels'

export function LockedReferenceHint() {
  return <p role="status" className="w-full text-xs text-muted-foreground">
    {surveyText('此素材已固定，请先在合成台解锁再删除。', 'Unlock this reference in Studio before deleting it.',
      'ปลดล็อกรูปอ้างอิงในสตูดิโอก่อนลบ')}
  </p>
}

type UploadProps = {
  label: string
  ready: boolean
  upload: (files: File[]) => Promise<ReferencePreview>
  onOpen: () => void
}
export function CustomReferenceUpload(props:UploadProps){
  const {safeMode}=useStudio()
  // Invalidate both open and still decoding previews when visibility changes.
  return <UploadForm key={String(safeMode)} {...props}/>
}
function UploadForm({ label, ready, upload, onOpen }:UploadProps) {
  const { privacyReady, privacyMarks } = useStudio()
  const input = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  const [preview, setPreview] = useState<ReferencePreview>()
  const [copies, setCopies] = useState(false)
  const [privateBatch, setPrivateBatch] = useState(false)
  const total = !preview ? 0 : preview.fresh + (copies ? preview.within + preview.existing : 0)
  const tr = surveyText

  async function prepare(files: File[]) {
    if (!ready || !files.length || preview || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setErrors([])
    try {
      const result = await upload(files)
      setCopies(false)
      setPrivateBatch(false)
      if (result.fresh + result.within + result.existing) setPreview(result)
      else setErrors(result.skipped)
    } catch {
      toast.error(t('本地素材保存失败'))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function save() {
    if (!preview || busyRef.current || !ready) return
    busyRef.current = true
    setBusy(true)
    try {
      const count = await preview.commit({ keepCopies: copies, privateBatch })
      setErrors(preview.skipped)
      if (count) {
        onOpen()
        toast.success(privateBatch
          ? tr('已标为私密，解锁后可见。', 'Marked private. Unlock to view.', 'ทำเครื่องหมายส่วนตัวแล้ว ปลดล็อกเพื่อดู')
          : t('已添加 {n} 张自定义素材', { n: count }))
      }
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('本地素材保存失败'))
    } finally {
      setPreview(undefined)
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0 max-w-full">
      <input ref={input} type="file" aria-label={label} accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void prepare(files)
        }} />
      <Button type="button" size="sm" variant="outline" aria-busy={busy} disabled={!ready || busy} onClick={() => input.current?.click()}>
        <UploadIcon />{busy ? t('正在保存…') : label}
      </Button>
      {preview && <Dialog open onOpenChange={open => { if (!open && !busyRef.current) setPreview(undefined) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader><DialogTitle>{tr('导入前核对', 'Review import', 'ตรวจสอบก่อนนำเข้า')}</DialogTitle></DialogHeader>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {[
              [tr('新增', 'New', 'ใหม่'), preview.fresh],
              [tr('新增中同名异图', 'New with same name', 'ชื่อซ้ำแต่ภาพต่างกัน'), preview.sameName],
              [tr('本批内重复', 'Repeated in batch', 'ซ้ำในชุด'), preview.within],
              [tr('已有相同内容', 'Already in library', 'มีอยู่ในคลังแล้ว'), preview.existing],
            ].map(([title, n]) => <div key={title} className="rounded-lg bg-muted/60 p-3">
              <dt className="text-xs text-muted-foreground">{title}</dt><dd className="text-xl font-medium tabular-nums">{n}</dd>
            </div>)}
          </dl>
          {preview.skipped.length > 0 && <details className="text-xs text-destructive"><summary>{tr('无效文件', 'Invalid files', 'ไฟล์ไม่ถูกต้อง')} · {preview.skipped.length}</summary>
            <ul className="max-h-28 overflow-auto break-all">{preview.skipped.map((message, i) => <li key={i}>{message}</li>)}</ul></details>}
          <p className="text-xs leading-relaxed text-muted-foreground">{tr('只按当前可见的同类原图逐字节查重。同名异图保留，旧素材不变。标签随记录保存，新副本不继承旧标签。', 'Exact bytes in the same visible library only. Different images with the same name are kept. Originals are untouched. Labels belong to each record and are not copied.', 'ตรวจซ้ำตามข้อมูลไฟล์ที่มองเห็นในหมวดเดียวกันเท่านั้น ภาพต่างกันชื่อเดียวกันจะถูกเก็บไว้ ไม่เปลี่ยนภาพเดิม ป้ายกำกับอยู่กับแต่ละรายการและไม่ถูกคัดลอก')}</p>
          {(preview.within + preview.existing > 0) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={copies} onChange={e => setCopies(e.target.checked)} />{tr('仍保留重复副本', 'Keep duplicates too', 'เก็บสำเนาที่ซ้ำด้วย')}</label>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={privateBatch} onChange={e => setPrivateBatch(e.target.checked)} />{tr('本批新记录标为私密', 'Mark imported records private', 'ตั้งรายการนำเข้าเป็นส่วนตัว')}</label>
          {ready && privacyReady && !busy && !privateBatch && preview.fresh > 0 &&
            <ImportSimilarity key={JSON.stringify(Object.keys(privacyMarks).filter(key => key.startsWith('asset:')))} preview={preview} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setPreview(undefined)}>{t('取消')}</Button>
            <Button disabled={busy || !ready} onClick={() => void save()}>{total ? tr('确认导入', 'Import', 'ยืนยันนำเข้า') + ' (' + total + ')' : tr('跳过全部重复项', 'Skip duplicates', 'ข้ามรายการซ้ำทั้งหมด')}</Button>
          </div>
        </DialogContent>
      </Dialog>}
      {errors.length > 0 && (
        <ul role="alert" className="mt-1 max-h-28 w-64 max-w-full overflow-auto break-words text-xs text-destructive">
          {errors.map((message, index) => <li key={index}>{message}</li>)}
        </ul>
      )}
    </div>
  )
}

export function ReferenceLibrarySwitcher({ custom, count, label, onChange, extra }: {
  custom: boolean
  count: number
  label: string
  onChange: (custom: boolean) => void
  extra?: { label: string; count: number; active: boolean; onClick: () => void }
}) {
  return (
    <div role="group" aria-label={t('素材来源')} className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant={custom || extra?.active ? 'outline' : 'default'} aria-pressed={!custom && !extra?.active} onClick={() => onChange(false)}>{t('内置图库')}</Button>
      <Button type="button" size="sm" variant={custom ? 'default' : 'outline'} aria-pressed={custom} onClick={() => onChange(true)}>{label} ({count})</Button>
      {extra && <Button type="button" size="sm" variant={extra.active ? 'default' : 'outline'} aria-pressed={extra.active} onClick={extra.onClick}>{extra.label} ({extra.count})</Button>}
    </div>
  )
}

type LocalReference = { id: string; 原图: string; 缩略图: string }

export function CustomReferenceGrid<T extends LocalReference>({ items, title, selectedId, ready, error, itemName, toggle, remove, onRemoved, renderAction, uploadRevision }: {
  items: T[]
  uploadRevision: number
  title: string
  selectedId?: string
  ready: boolean
  error: string
  renderAction?: (item:T) => import('react').ReactNode
  itemName: (item: T) => string
  toggle: (item: T) => void
  remove: (id: string) => Promise<void>
  onRemoved: (id: string) => void
}) {
  // Reset only for a successful upload in this tab, not rejected files or remote edits.
  const [search, setSearch] = useState({ text: '', uploadRevision })
  const query = search.uploadRevision === uploadRevision ? search.text : ''
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const { safeMode, privacyMarks, privacyReady, recipe, photoLocks, hydrated } = useStudio()
  const removed = useRef(onRemoved)
  useLayoutEffect(() => { removed.current = onRemoved }, [onRemoved])
  const locked = (item: T) => (['costume','pose'] as const).some(key =>
    photoLocks[key] && recipe[key]?.source === 'upload' && recipe[key].id === item.id)
  const allowed=items.filter(item=>privacyReady && (!safeMode||!assetIsPrivate(item,privacyMarks)))
  const visible = allowed.filter((item) => itemName(item).toLowerCase().includes(query.trim().toLowerCase()))
  const preview = allowed.find((item) => item.id === previewId)
  if (previewId !== null && !preview) setPreviewId(null)

  async function deleteItem(item: T) {
    if (!hydrated || deleting || locked(item) || !window.confirm(t('确定删除这张自定义素材？'))) return
    setDeleting(true)
    try {
      await remove(item.id)
      removed.current(item.id)
      setPreviewId(null)
    } catch {
      toast.error(t('删除失败'))
    } finally { setDeleting(false) }
  }

  return (
    <section aria-label={title} className="space-y-4">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="relative max-w-md">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(event) => setSearch({ text: event.target.value, uploadRevision })} aria-label={t('搜索自定义素材')} placeholder={t('搜索自定义素材')} className="pl-9" />
      </div>
      {!ready || !privacyReady ? (
        !error && <p role="status" className="text-sm text-muted-foreground">{t('正在读取自定义素材…')}</p>
      ) : !visible.length ? (
        <EmptyState title={query.trim() ? t('未找到匹配的自定义素材') : t('暂无自定义素材')} />
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {visible.map((item) => {
            const name = itemName(item)
            const picked = selectedId === item.id
            return (
              <li key={item.id} className="min-w-0 overflow-hidden rounded-lg border bg-background">
                <button type="button" aria-label={t('预览 {name}', { name })} onClick={() => setPreviewId(item.id)}
                  className="block aspect-[4/5] w-full cursor-zoom-in bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <img src={item.缩略图} alt={name} loading="lazy" className="size-full object-contain" />
                </button>
                <div className="space-y-2 p-2.5">
                  <div title={name} className="line-clamp-2 min-h-8 wrap-anywhere text-xs leading-4 font-medium">{name}</div>
                  <Button type="button" size="sm" disabled={deleting} variant={picked ? 'secondary' : 'outline'} className="w-full" aria-pressed={picked} onClick={() => toggle(item)}>
                    {picked ? <CheckIcon /> : <PlusIcon />}{picked ? t('已选') : t('加入配方')}
                  </Button>
                  <ManualPrivacyTag kind="asset" id={item.id} />
                  {renderAction?.(item)}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open && !deleting) setPreviewId(null) }}>
        {preview && <DialogContent className="max-h-[90dvh] w-[95vw] overflow-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle className="wrap-anywhere pr-5">{itemName(preview)}</DialogTitle></DialogHeader>
          <ZoomViewport imageUrl={preview.原图} alt={itemName(preview)} className="h-[50dvh] min-h-40" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={deleting} variant={selectedId === preview.id ? 'secondary' : 'default'} aria-pressed={selectedId === preview.id}
              onClick={() => toggle(preview)}>{selectedId === preview.id ? <CheckIcon /> : <PlusIcon />}{selectedId === preview.id ? t('已选') : t('加入配方')}</Button>
            <Button variant="outline" asChild>
              <a href={preview.原图} download={`${itemName(preview)}.${preview.原图.match(/^data:image\/(\w+)/)?.[1] || 'png'}`}><DownloadIcon />{t('下载高清原图')}</a>
            </Button>
            <Button type="button" variant="outline" disabled={!hydrated || deleting || locked(preview)} onClick={() => void deleteItem(preview)}><Trash2Icon />{t('删除素材')}</Button>
            {locked(preview) && <LockedReferenceHint />}
          </div>
        </DialogContent>}
      </Dialog>
    </section>
  )
}
