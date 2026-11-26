import { useRef, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRightIcon, ImagesIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { t } from '@/i18n'
import { GALLERY_STATUS_LABELS, galleryErrorMessage } from '@/lib/galleryMessages'
import { isRunningHubProvider, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { galleryWorkUrl, publicationFailures, validatePublishFields } from '@/services/zzaiGallery'
import { useGalleryPublishing, type GalleryReceipt } from '@/store/galleryPublishing'
import type { GenerationHistoryItem } from '@/types/gallery'

export function GalleryPublishButton({ item }: { item: GenerationHistoryItem }) {
  const [open, setOpen] = useState(false)
  const { receipts } = useGalleryPublishing()
  const receipt = receipts[item.id]
  const label = receipt?.status === 'published' ? '查看画廊作品' : receipt ? '画廊发布状态' : '发到画廊'
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" aria-label={t(label)} title={t(label)}>
        <ImagesIcon />{t(label)}
      </Button>
    </DialogTrigger>
    {open && <GalleryPublishContent item={item} receipt={receipt} />}
  </Dialog>
}

function GalleryPublishContent({ item, receipt }: { item: GenerationHistoryItem; receipt?: GalleryReceipt }) {
  const { keyConfigured, ready, submit, refresh } = useGalleryPublishing()
  const [title, setTitle] = useState(() => receipt?.title || Array.from(item.recipeSummary || t('角色图')).slice(0, 120).join(''))
  const [prompt, setPrompt] = useState(item.prompt || '')
  const [model, setModel] = useState(() => {
    const saved = item.model || ''
    if (isRunningHubProvider(item.provider) &&
        [RUNNINGHUB_MODEL_NAME, RUNNINGHUB_APPS[item.provider].appId].includes(saved.trim())) {
      return 'qwen-image-global-2.1'
    }
    return saved
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const image = useRef<HTMLImageElement>(null)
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

  function confirm(event: FormEvent) {
    event.preventDefault()
    const fields = { title, prompt, model }
    const invalid = validatePublishFields(fields)
    if (invalid) { setError(t(invalid)); return }
    const dimensions = image.current?.naturalWidth
      ? { width: image.current.naturalWidth, height: image.current.naturalHeight } : undefined
    void run(() => submit(item, fields, dimensions))
  }

  return <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl p-4 sm:max-w-[48rem] sm:p-6">
    <DialogHeader className="pr-6">
      <DialogTitle>{t('发到真真 AI 画廊')}</DialogTitle>
      <DialogDescription>{t('发布后，成图、作品标题、提示词和模型将公开展示。请确认你有权分享这张图。')}</DialogDescription>
    </DialogHeader>
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)]">
      <div className="overflow-hidden rounded-xl border bg-muted/50">
        <img ref={image} src={item.imageUrl} alt={t('待发布的生成图')} className="mx-auto max-h-[48dvh] w-full object-contain" />
      </div>
      <form onSubmit={confirm} className="min-w-0 space-y-3">
        {canPublish ? <>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('作品标题')}</span>
            <Input value={title} onChange={(event) => setTitle(event.target.value)} required disabled={busy} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('公开提示词')}</span>
            <Textarea className="min-h-20" value={prompt} onChange={(event) => setPrompt(event.target.value)} required disabled={busy} />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('实际模型 ID')}</span>
            <Input value={model} onChange={(event) => setModel(event.target.value)} required disabled={busy} />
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
          {canPublish && <Button type="submit" disabled={busy || !ready || !keyConfigured}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <ImagesIcon />}
            {t(receipt ? '确认重新发布' : '确认公开发布')}
          </Button>}
          {publicUrl && <Button asChild><a href={publicUrl} target="_blank" rel="noopener noreferrer">{t('打开画廊作品')}<ArrowUpRightIcon /></a></Button>}
          {receipt?.status === 'pending' && <Button type="button" variant="outline" disabled={busy || !keyConfigured}
            onClick={() => void run(() => refresh(receipt))}>{t('查询发布状态')}</Button>}
          {!canPublish && !publicUrl && <Button type="button" variant="ghost" asChild><Link to="/gallery">{t('真真 AI 画廊')}</Link></Button>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
    </div>
  </DialogContent>
}
