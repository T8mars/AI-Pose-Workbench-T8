import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRightIcon, ImagesIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { t } from '@/i18n'
import { GALLERY_STATUS_LABELS, galleryErrorMessage } from '@/lib/galleryMessages'
import { isRunningHubProvider, RUNNINGHUB_APPS, RUNNINGHUB_ANGLE_MODEL_NAME, RUNNINGHUB_MASK_MODEL_NAME, RUNNINGHUB_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { galleryWorkUrl, prepareGalleryCover, publicationFailures, validatePublishFields, type PublicGalleryCover, type PublishFields } from '@/services/zzaiGallery'
import { useGalleryPublishing, type GalleryReceipt } from '@/store/galleryPublishing'
import { outputIsPrivate } from '@/lib/manualPrivacy'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'

export function GalleryPublishButton({ item }: { item: GenerationHistoryItem }) {
  const {privacyMarks,privacyReady}=useStudio()
  if (!privacyReady || outputIsPrivate(item,privacyMarks)) return null
  return <PublishableGalleryButton key={item.id} item={item} />
}

function PublishableGalleryButton({ item }: { item: GenerationHistoryItem }) {
  // Keep text only for this mounted result. Closing always drops the detached PNG
  // and changing the source never carries over a preview or a confirmation.
  const [editor, setEditor] = useState<{ source: string; open: boolean; draft?: PublishFields }>()
  const current = editor?.source === item.imageUrl ? editor : undefined
  const { receipts } = useGalleryPublishing()
  const receipt = receipts[item.id]
  const label = receipt?.status === 'published' ? '查看画廊作品' : receipt ? '画廊发布状态' : '发到画廊'
  return <Dialog open={current?.open ?? false} onOpenChange={open => setEditor({ source: item.imageUrl, open, draft: current?.draft })}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" aria-label={t(label)} title={t(label)}>
        <ImagesIcon />{t(label)}
      </Button>
    </DialogTrigger>
    {current?.open && <GalleryPublishContent item={item} receipt={receipt}
      draft={current.draft} setDraft={draft => setEditor({ ...current, draft })} />}
  </Dialog>
}

function galleryModel(item: GenerationHistoryItem) {
  const saved = item.model || ''
  if (isRunningHubProvider(item.provider)) {
    const { appId, angleAppId } = RUNNINGHUB_APPS[item.provider]
    const qwenAppModels = [RUNNINGHUB_MODEL_NAME, RUNNINGHUB_ANGLE_MODEL_NAME, RUNNINGHUB_MASK_MODEL_NAME, appId, angleAppId]
    if (qwenAppModels.includes(saved.trim())) return 'qwen-image-global-2.1'
  }
  return saved
}

function GalleryPublishContent({ item, receipt, draft, setDraft }: {
  item: GenerationHistoryItem; receipt?: GalleryReceipt; draft?: PublishFields; setDraft: (next: PublishFields) => void
}) {
  const { keyConfigured, ready, storageError, submit, refresh } = useGalleryPublishing()
  const fields = draft ?? { title: receipt?.title || '', prompt: '', model: galleryModel(item) }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cover, setCover] = useState<PublicGalleryCover | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const objectUrl = useRef('')
  const preparation = useRef<AbortController | null>(null)
  const [preparing, setPreparing] = useState(false)
  useEffect(() => () => {
    preparation.current?.abort()
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
  }, [])
  const locked = useRef(false)
  const failure = receipt?.failure ? publicationFailures[receipt.failure] : undefined
  const publicUrl = receipt?.status === 'published' && receipt.slug ? galleryWorkUrl(receipt.slug) : undefined
  const canPublish = !receipt || (receipt.status === 'failed' && failure?.retry)

  async function run(operation: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try { await operation() } catch (cause) { setError(galleryErrorMessage(cause)) }
    finally { locked.current = false; setBusy(false) }
  }

  async function prepare() {
    if (preparation.current || busy || cover) return
    const controller = new AbortController()
    preparation.current = controller
    setPreparing(true)
    setError('')
    try {
      const prepared = await prepareGalleryCover(item.imageUrl, controller.signal)
      controller.signal.throwIfAborted()
      objectUrl.current = URL.createObjectURL(prepared.blob)
      setPreviewUrl(objectUrl.current)
      setCover(prepared)
    }
    catch (cause) { if (!controller.signal.aborted) setError(galleryErrorMessage(cause)) }
    finally {
      if (preparation.current === controller) preparation.current = null
      if (!controller.signal.aborted) setPreparing(false)
    }
  }

  function confirm() {
    if (!canPublish || !keyConfigured || !ready || busy) return
    const invalid = validatePublishFields(fields)
    if (invalid) { setError(t(invalid)); return }
    if (cover && previewUrl) void run(() => submit(item, fields, cover))
  }

  return <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl p-4 sm:max-w-[48rem] sm:p-6">
    <DialogHeader className="pr-6">
      <DialogTitle>{t('发到真真 AI 画廊')}</DialogTitle>
      <DialogDescription>{t('发布仅包含下方预览图、你填写的标题和公开说明，以及实际模型 ID。原提示词和参考图不会发送。请确认你有权分享。')}</DialogDescription>
    </DialogHeader>
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)]">
      {canPublish && <div className="overflow-hidden rounded-xl border bg-muted/50">
        {cover && previewUrl ? <>
          <img src={previewUrl} alt={t('待发布的生成图')} className="mx-auto max-h-[48dvh] w-full object-contain" />
          <p className="p-3 text-xs text-muted-foreground">{t('PNG 副本 · {width} × {height} · 已去除原图元数据', { width: cover.width, height: cover.height })}</p>
        </> : <div className="space-y-2 p-3">
          <Button type="button" variant="outline" disabled={preparing || busy} onClick={() => void prepare()}>
            {preparing && <LoaderCircleIcon className="animate-spin" />}{t('准备发布预览')}
          </Button>
          <p className="text-xs text-muted-foreground">{t('仅在点击预览后读取图片；如果原图保存在远端，可能需要下载。确认发布前不上传任何图片。')}</p>
        </div>}
      </div>}
      {/* A public action must never be an implicit submit from a text input. */}
      <div className="min-w-0 space-y-3">
        {storageError ? <p role="alert" className="text-sm text-destructive">{t('无法使用本地发布记录，请检查浏览器存储。')}</p>
          : !ready && <p role="status">{t('正在读取发布记录…')}</p>}
        {canPublish ? <>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('作品标题')}</span>
            <Input value={fields.title} onChange={(event) => setDraft({ ...fields, title: event.target.value })} required disabled={busy} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('公开说明（必填）')}</span>
            <Textarea className="min-h-20" value={fields.prompt} onChange={(event) => setDraft({ ...fields, prompt: event.target.value })} required disabled={busy} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('实际模型 ID')}</span>
            <Input value={fields.model} onChange={(event) => setDraft({ ...fields, model: event.target.value })} required disabled={busy} />
          </label>
        </> : <p className="wrap-anywhere text-sm font-medium">{receipt?.title}</p>}

        {receipt && <div role="status" className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{t(busy && receipt.status === 'unknown' ? '正在提交到画廊…' : GALLERY_STATUS_LABELS[receipt.status])}</p>
          {receipt.id && <p className="text-xs text-muted-foreground">{t('作品编号 {id}', { id: receipt.id })}</p>}
          {receipt.status === 'unknown' && <p className="text-xs text-muted-foreground">{t('请前往画廊页读取「我的作品」核对提交结果。')}</p>}
          {receipt.status === 'failed' && <p className="text-xs text-muted-foreground">{t(failure?.label ?? '真真 AI 未说明失败原因。')}</p>}
        </div>}
        {!keyConfigured && <Button type="button" variant="outline" asChild>
          <Link to="/settings">{t('配置真真 AI API Key')}</Link>
        </Button>}
        <div className="flex flex-wrap items-center gap-2">
          {canPublish && <Button type="button" onClick={confirm} disabled={busy || !ready || !keyConfigured || !previewUrl}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <ImagesIcon />}
            {t(receipt ? '确认重新发布' : '确认公开发布')}
          </Button>}
          {publicUrl && <Button asChild><a href={publicUrl} target="_blank" rel="noopener noreferrer">{t('打开画廊作品')}<ArrowUpRightIcon /></a></Button>}
          {receipt?.status === 'pending' && <Button type="button" variant="outline" disabled={busy || !keyConfigured}
            onClick={() => void run(() => refresh(receipt))}>{t('查询发布状态')}</Button>}
          {!canPublish && !publicUrl && <Button type="button" variant="ghost" asChild><Link to="/gallery">{t('真真 AI 画廊')}</Link></Button>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  </DialogContent>
}
