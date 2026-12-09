import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { createGalleryWork, GalleryRequestError, getGalleryWork, publicationFailures, uploadGalleryCover, validatePublishFields, type GalleryStatus, type GalleryWork, type PublicGalleryCover, type PublishFields } from '@/services/zzaiGallery'
import { outputIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from './useManualPrivacy'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'

const STORAGE_KEY = 'pose_atlas_gallery_publications_v1'
export type GalleryReceipt = {
  historyId: string
  title: string
  status: GalleryStatus | 'unknown'
  createdAt: number
  id?: number
  slug?: string
  failure?: string
}
type Receipts = Record<string, GalleryReceipt>

function withWork(receipt: GalleryReceipt, work: GalleryWork): GalleryReceipt {
  return { ...receipt, id: work.id, title: work.title, slug: work.slug, status: work.status, failure: work.publication_error }
}

interface GalleryPublishing {
  receipts: Receipts
  ready: boolean
  keyConfigured: boolean
  submit: (item: GenerationHistoryItem, fields: PublishFields, cover: PublicGalleryCover) => Promise<void>
  refresh: (receipt: GalleryReceipt) => Promise<void>
}

const GalleryContext = createContext<GalleryPublishing | null>(null)

export function GalleryPublishingProvider({ children }: { children: ReactNode }) {
  const key = useStudio().apiConfig.providers.seedance.apiKey.trim()
  const [receipts, setReceipts] = useState<Receipts>({})
  const [ready, setReady] = useState(false)
  const channelRef = useRef<BroadcastChannel | null>(null)
  const tracking = useRef(new Set<string>())
  const rateLimits = useRef(new Map<string, number>())

  async function persist(change: (saved: Receipts) => Receipts) {
    const updated = await idbUpdate<Receipts>(STORAGE_KEY, (saved) => change(saved ?? {}))
    setReceipts(updated)
    channelRef.current?.postMessage(null)
    return updated
  }

  useEffect(() => {
    let active = true
    const refresh = () => void idbRead<Receipts>(STORAGE_KEY).then((saved) => {
      if (!active) return
      setReceipts(saved ?? {})
      setReady(true)
    }).catch(() => { /* Publication requires durable storage. */ })
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(STORAGE_KEY)
    channelRef.current = channel
    if (channel) channel.onmessage = refresh
    refresh()
    return () => {
      active = false
      channel?.close()
      channelRef.current = null
    }
  }, [])

  async function updateWork(receipt: GalleryReceipt, work: GalleryWork) {
    const next = withWork(receipt, work)
    await persist((saved) => {
      const current = saved[receipt.historyId]
      // A response from an older publication must never overwrite a newer retry.
      if (!current || current.createdAt !== receipt.createdAt || current.status === 'published' ||
          (current.id && current.id !== work.id)) return saved
      return { ...saved, [receipt.historyId]: next }
    })
    return next
  }

  async function track(receipt: GalleryReceipt, apiKey: string) {
    if (!receipt.id || receipt.status !== 'pending') return
    const identity = receipt.historyId + ':' + receipt.id
    if (tracking.current.has(identity)) return
    tracking.current.add(identity)
    const id = receipt.id
    const deadline = Date.now() + 4 * 60_000
    let delay = 4000
    try {
      while (delay <= deadline - Date.now()) {
        await new Promise<void>((done) => setTimeout(done, delay))
        try {
          const work = await getGalleryWork(id, apiKey)
          if (work.status !== 'pending') {
            await updateWork(receipt, work)
            return
          }
          delay = 4000
        } catch (error) {
          if (error instanceof GalleryRequestError && error.status >= 400 && error.status < 500 && error.status !== 429) return
          delay = Math.max(delay, error instanceof GalleryRequestError ? error.retryAfter * 1000 : 0)
        }
      }
    } finally { tracking.current.delete(identity) }
  }

  const trackSaved = useEffectEvent(() => {
    if (key) for (const receipt of Object.values(receipts)) void track(receipt, key)
  })
  useEffect(() => { if (ready) trackSaved() }, [ready, key])

  async function refresh(receipt: GalleryReceipt) {
    if (!key || !receipt.id) return
    const work = await getGalleryWork(receipt.id, key)
    const next = await updateWork(receipt, work)
    void track(next, key)
  }

  async function submit(item: GenerationHistoryItem, fields: PublishFields, cover: PublicGalleryCover) {
    const invalid = validatePublishFields(fields)
    if (invalid) throw new Error(invalid)
    if (!ready) throw new Error('无法使用本地发布记录，请检查浏览器存储。')
    if (outputIsPrivate(item,await readPrivacyMarks())) throw new Error('私密成片不能公开发布。')
    if (!key) throw new Error('请先配置自己的真真 AI API Key。')
    const cooldown = (rateLimits.current.get(key) ?? 0) - Date.now()
    if (cooldown > 0) throw new GalleryRequestError(429, Math.ceil(cooldown / 1000))

    const prior = receipts[item.id]
    const record: GalleryReceipt = { historyId: item.id, title: fields.title.trim(), status: 'unknown', createdAt: Date.now() }
    await persist((saved) => {
      const current = saved[item.id]
      if (current && (current.status !== 'failed' || !current.failure || !publicationFailures[current.failure]?.retry || current.createdAt !== prior?.createdAt)) {
        throw new Error('这张图已有发布记录，请先查看当前状态。')
      }
      return { ...saved, [item.id]: record }
    })

    async function restorePreviousReceipt() {
      await persist((saved) => {
        if (saved[item.id]?.createdAt !== record.createdAt) return saved
        const next = { ...saved }
        if (prior) next[item.id] = prior
        else delete next[item.id]
        return next
      })
    }
    let work: GalleryWork
    let createAttempted = false
    try {
      if (outputIsPrivate(item, await readPrivacyMarks())) throw new Error('私密成片不能公开发布。')
      const coverUrl = await uploadGalleryCover(cover, key)
      if (outputIsPrivate(item, await readPrivacyMarks())) throw new Error('私密成片不能公开发布。')
      createAttempted = true
      work = await createGalleryWork(fields, coverUrl, key, cover)
    } catch (error) {
      if (error instanceof GalleryRequestError && error.status === 429) rateLimits.current.set(key, Date.now() + (error.retryAfter || 30) * 1000)
      if (!createAttempted || (error instanceof GalleryRequestError && [400, 401, 403, 404, 413, 429].includes(error.status))) {
        await restorePreviousReceipt()
        throw error
      }
      // A lost create response may already have created a public work. Never replay it.
      throw new Error('画廊未返回明确回执，请先到「我的作品」核对。')
    }
    try {
      const next = await updateWork(record, work)
      void track(next, key)
    } catch {
      const next = withWork(record, work)
      setReceipts((saved) => ({ ...saved, [item.id]: next }))
      void track(next, key)
    }
  }

  return <GalleryContext.Provider value={{ receipts, ready, keyConfigured: Boolean(key), submit, refresh }}>{children}</GalleryContext.Provider>
}

// oxlint-disable-next-line react/only-export-components
export function useGalleryPublishing() {
  const state = useContext(GalleryContext)
  if (!state) throw new Error('GalleryPublishingProvider is missing')
  return state
}
