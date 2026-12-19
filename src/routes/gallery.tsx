import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowUpRightIcon, ImageIcon, LoaderCircleIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/common/EmptyState'
import { GALLERY_STATUS_LABELS, galleryErrorMessage } from '@/lib/galleryMessages'
import { visibleGalleryRecords } from '@/lib/galleryPublication'
import { PageHeader } from '@/components/common/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { galleryWorkUrl, listGalleryWorks, PUBLIC_GALLERY_URL, publicationFailures, type GalleryWork } from '@/services/zzaiGallery'
import { useGalleryPublishing } from '@/store/galleryPublishing'
import { useStudio } from '@/store/studioStore'

export const Route = createFileRoute('/gallery')({
  staticData: { title: '真真 AI 画廊' },
  component: GalleryPage,
})

function GalleryPage() {
  const { receipts, ready, storageError, refresh, keyConfigured } = useGalleryPublishing()
  const { apiConfig, history, privacyReady, privacyMarks, hydrated, safeMode } = useStudio()
  const [check, setCheck] = useState<string | null>(null)
  const [error, setError] = useState('')
  const loaded = ready && privacyReady && hydrated
  const records = visibleGalleryRecords(receipts, history, privacyMarks, safeMode, loaded)

  return <>
    <PageHeader title={t('真真 AI 画廊')} actions={
      <Button asChild><a href={PUBLIC_GALLERY_URL} target="_blank" rel="noopener noreferrer">
        {t('浏览公开画廊')}<ArrowUpRightIcon />
      </a></Button>
    } />
    <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t('本机发布记录')}</h2>
        <Button variant="outline" size="sm" asChild><Link to="/history">{t('从历史记录选择作品')}</Link></Button>
      </div>
      {storageError ? <p role="alert" className="text-sm text-destructive">{t('无法使用本地发布记录，请检查浏览器存储。')}</p>
        : !loaded ? <p role="status" className="text-sm text-muted-foreground">{t('正在读取发布记录…')}</p>
        : !records.length ? <EmptyState icon={ImageIcon} title={t('暂无画廊发布记录')} />
          : <ul className="divide-y">
            {records.map((record) => {
              const link = record.status === 'published' && record.slug ? galleryWorkUrl(record.slug) : undefined
              const failure = record.failure ? publicationFailures[record.failure] : undefined
              const preview = history.find((item) => item.id === record.historyId)?.imageUrl
              return <li key={record.historyId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground">
                  {preview ? <img src={preview} alt="" loading="lazy" className="size-full object-cover" /> : <ImageIcon aria-hidden="true" className="size-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere text-sm font-medium">{record.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="secondary">{t(GALLERY_STATUS_LABELS[record.status])}</Badge>
                    {record.id && <span>{t('作品编号 {id}', { id: record.id })}</span>}
                    {failure && <span>{t(failure.label)}</span>}
                  </div>
                </div>
                {link && <Button variant="outline" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer">
                  {t('打开画廊作品')}<ArrowUpRightIcon />
                </a></Button>}
                {record.status === 'pending' && <Button variant="outline" size="sm" disabled={!keyConfigured || check !== null} onClick={() => {
                  setCheck(record.historyId)
                  setError('')
                  void refresh(record).catch((cause) => setError(galleryErrorMessage(cause))).finally(() => setCheck(null))
                }}>{check === record.historyId ? <LoaderCircleIcon className="animate-spin" /> : <RefreshCwIcon />}{t('查询发布状态')}</Button>}
              </li>
            })}
          </ul>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
    {keyConfigured
      ? <AccountWorks apiKey={apiConfig.providers.seedance.apiKey} />
      : <Button variant="outline" className="w-fit" asChild><Link to="/settings">{t('配置真真 AI API Key')}</Link></Button>}
  </>
}

function AccountWorks({ apiKey }: { apiKey: string }) {
  const [works, setWorks] = useState<GalleryWork[]>([])
  const [busy, setBusy] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function load(offset: number) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const next = await listGalleryWorks(apiKey, offset, controller.signal)
      setWorks((previous) => offset ? [...previous, ...next.works.filter((work) => !previous.some((entry) => entry.id === work.id))] : next.works)
      setMore(next.more)
      setCursor(next.nextOffset)
      setLoaded(true)
    } catch (cause) {
      if (!controller.signal.aborted) setError(galleryErrorMessage(cause))
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className="space-y-3 rounded-2xl border bg-card p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{t('我的作品')}</h2>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(0)}>
        {busy ? <LoaderCircleIcon className="animate-spin" /> : <RefreshCwIcon />}{t('读取真真 AI 作品')}
      </Button>
    </div>
    {loaded && !works.length && <p className="text-sm text-muted-foreground">{t('已读取的页中没有来自本工作台的作品。')}</p>}
    {works.length > 0 && <ul className="divide-y">
      {works.map((work) => {
        const link = work.status === 'published' ? galleryWorkUrl(work.slug) : undefined
        return <li key={work.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <span className="min-w-0 flex-1 wrap-anywhere">{work.title}</span>
          <Badge variant="secondary">{t(GALLERY_STATUS_LABELS[work.status])}</Badge>
          <span className="text-xs text-muted-foreground">#{work.id}</span>
          {link && <Button variant="ghost" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer">
            {t('打开画廊作品')}<ArrowUpRightIcon />
          </a></Button>}
        </li>
      })}
    </ul>}
    {more && <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(cursor)}>{t('继续读取')}</Button>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>
}
