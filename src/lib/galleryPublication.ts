import { historyMediaStatus } from './generationPrivacy'
import { isMarked, outputIsPrivate, type PrivacyMarks } from './manualPrivacy'
import type { GalleryStatus, GalleryWork } from '../services/zzaiGallery'
import type { GenerationHistoryItem } from '../types/gallery'

export type GalleryReceipt = {
  historyId: string
  title: string
  status: GalleryStatus | 'unknown'
  createdAt: number
  id?: number
  slug?: string
  failure?: string
}
export type Receipts = Record<string, GalleryReceipt>

/** A manual check and a background poll can complete out of order, even across tabs. */
export function mergeGalleryWork(saved: Receipts, observed: GalleryReceipt, work: GalleryWork): Receipts {
  const current = saved[observed.historyId]
  if (!current || current.createdAt !== observed.createdAt ||
      (current.status !== 'unknown' && current.status !== 'pending') ||
      (current.id !== undefined && current.id !== work.id) ||
      (observed.id !== undefined && observed.id !== work.id)) return saved
  return { ...saved, [observed.historyId]: {
    ...current, id: work.id, title: work.title, slug: work.slug, status: work.status, failure: work.publication_error,
  } }
}

/** Do not render private titles, thumbnails or links. Keep the record on disk
 * so hiding and later restoring a photo can never enable duplicate submission. */
export function visibleGalleryRecords(receipts: Receipts, history: GenerationHistoryItem[], marks: PrivacyMarks,
  safeMode: boolean, ready: boolean) {
  if (!ready) return []
  const photos = new Map(history.map(item => [item.id, item]))
  return Object.values(receipts).filter(({ historyId }) => {
    const item = photos.get(historyId)
    return item ? !outputIsPrivate(item, marks) && !(safeMode && historyMediaStatus(item) === 'restricted')
      : !isMarked(marks, 'job', historyId) && !isMarked(marks, 'result', historyId)
  }).sort((a, b) => b.createdAt - a.createdAt)
}
