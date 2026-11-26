import { isRunningHubProvider, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import type { RunningHubTaskHandle } from '@/services/runningHub'
import type { SeedanceTaskHandle } from '@/services/seedance'
import type { GenerationSnapshot } from '@/types/gallery'

export const BATCH_COUNTS = [1, 2, 4, 8] as const
// Keep the original IndexedDB key so existing Seedance batches survive the upgrade.
export const BATCH_STORAGE_KEY = 'pose_atlas_seedance_batch_v1'

export type BatchProvider = 'seedance' | RunningHubProvider
export const isBatchProvider = (value: unknown): value is BatchProvider => value === 'seedance' || isRunningHubProvider(value)
export const batchProvider = (batch: Pick<SeedanceBatch, 'snapshot'>): BatchProvider => {
  const provider = batch.snapshot.settings.activeProvider
  return isBatchProvider(provider) ? provider : 'seedance'
}

export interface BatchItem {
  id: string
  status: 'queued' | 'submitting' | 'running' | 'attention' | 'unknown' | 'done' | 'failed'
  task?: SeedanceTaskHandle | RunningHubTaskHandle
  resultId?: string
  error?: string
}

export interface SeedanceBatch {
  id: string
  createdAt: number
  snapshot: GenerationSnapshot
  summary: string
  paused: boolean
  items: BatchItem[]
}

export interface SeedanceQueue {
  batches: SeedanceBatch[]
  paused: boolean
}

export type StoredSeedanceQueue = SeedanceQueue | SeedanceBatch

export function seedanceQueue(saved?: StoredSeedanceQueue | null): SeedanceQueue {
  return saved && 'batches' in saved ? saved : { batches: saved ? [saved] : [], paused: saved?.paused ?? false }
}

export function restoreBatch(batch: SeedanceBatch | undefined) {
  if (!batch) return null
  return {
    ...batch,
    items: batch.items.map((item): BatchItem => item.status === 'submitting'
      ? { ...item, status: item.task ? 'running' : 'unknown' }
      : item),
  }
}

export function batchHasPending(batch: SeedanceBatch | null) {
  return Boolean(batch?.items.some((item) => item.status !== 'done' && item.status !== 'failed'))
}

export function nextBatchJob(items: BatchItem[], active: Pick<ReadonlySet<string>, 'has'>,
  attempted: ReadonlySet<string>, eligible: ReadonlySet<string>, recoverable: ReadonlySet<string>) {
  const known = items.find((item) => item.task && !active.has(item.id) &&
    ((item.status === 'running' && (!attempted.has(item.id) || recoverable.has(item.id))) ||
      (item.status === 'attention' && recoverable.has(item.id))))
  return known ?? items.find((item) => item.status === 'queued' && !active.has(item.id) && eligible.has(item.id))
}
