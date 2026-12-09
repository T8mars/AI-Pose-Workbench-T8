import { isRunningHubProvider, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import type { RunningHubTaskHandle } from '@/services/runningHub'
import type { SeedanceTaskHandle } from '@/services/seedance'
import type { GenerationSnapshot } from '@/types/gallery'
import type { BatchFailureKind, RunningHubSubmitDiagnostic } from '@/lib/generationFailure'
import { taskStamp, type TaskMilestones } from '@/lib/taskDiagnostics'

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
  status: 'queued' | 'preparing' | 'submitting' | 'running' | 'attention' | 'unknown' | 'done' | 'failed'
  // Only actionable while a live window also holds this confirmation.
  confirmation?: string
  referenceBindings?: Array<{ nodeId: string; fieldName: string }>
  task?: SeedanceTaskHandle | RunningHubTaskHandle
  resultId?: string
  error?: string
  failure?: BatchFailureKind
  runningHubRejection?: RunningHubSubmitDiagnostic
  milestones?: TaskMilestones
  variant?: { snapshot: GenerationSnapshot; summary: string }
}

export interface SeedanceBatch {
  id: string
  createdAt: number
  snapshot: GenerationSnapshot
  summary: string
  paused: boolean
  serial?: true
  items: BatchItem[]
}

export interface SeedanceQueue {
  batches: SeedanceBatch[]
  /** Legacy pause for receipt tracking; never set by the new submission pause. */
  paused: boolean
  submissionPaused?: boolean
}

export type StoredSeedanceQueue = SeedanceQueue | SeedanceBatch
const withoutMilestones = ({milestones:_milestones,...item}:BatchItem) => item

export function seedanceQueue(saved?: StoredSeedanceQueue | null): SeedanceQueue {
  return saved && 'batches' in saved ? saved : { batches: saved ? [saved] : [], paused: saved?.paused ?? false }
}

export function restoreBatch(batch: SeedanceBatch | undefined) {
  if (!batch) return null
  return {
    ...batch,
    items: batch.items.map((item): BatchItem => item.status === 'submitting'
      ? { ...item, status: item.task ? 'running' : 'unknown', confirmation: undefined }
      : item.status === 'preparing' ? { ...withoutMilestones(item), status: 'queued', confirmation: undefined } : item),
  }
}

export function batchHasPending(batch: SeedanceBatch | null) {
  return Boolean(batch?.items.some((item) => item.status !== 'done' && item.status !== 'failed'))
}

export function nextBatchJob(items: BatchItem[], active: Pick<ReadonlySet<string>, 'has'>,
  attempted: ReadonlySet<string>, eligible: Pick<ReadonlySet<string>, 'has'>, recoverable: ReadonlySet<string>) {
  const known = items.find((item) => item.task && !active.has(item.id) &&
    ((item.status === 'running' && (!attempted.has(item.id) || recoverable.has(item.id))) ||
      (item.status === 'attention' && recoverable.has(item.id))))
  return known ?? items.find((item) => item.status === 'queued' && !active.has(item.id) && eligible.has(item.id))
}

export function editBatchItems(queue: SeedanceQueue, update: (item: BatchItem, batch: SeedanceBatch) => BatchItem) {
  let changed = false
  const batches = queue.batches.map((batch) => {
    const items = batch.items.map((item) => update(item, batch))
    if (!items.some((item, i) => item !== batch.items[i])) return batch
    changed = true
    return { ...batch, items }
  })
  return changed ? { ...queue, batches } : queue
}

export function serialHead(batch: SeedanceBatch) {
  return batch.items.find(item => item.status !== 'done')
}

function occupiesRunningHub(item: BatchItem, active: Pick<ReadonlySet<string>, 'has'>) {
  return active.has(item.id) || ['preparing', 'submitting', 'running', 'attention', 'unknown'].includes(item.status)
}

/** Only a successfully saved result advances the serial batch. Same-region manual work must not overlap it. */
export function canDispatchBatchSubmission(queue: SeedanceQueue, batch: SeedanceBatch, job: BatchItem,
  active: Pick<ReadonlySet<string>, 'has'>, authorized: (id: string) => boolean, legacyProvider?: RunningHubProvider) {
  const provider = batchProvider(batch)
  if (!isRunningHubProvider(provider)) return true
  const sameRegion = queue.batches.filter(entry => batchProvider(entry) === provider)
  if (batch.serial) {
    return provider !== legacyProvider && serialHead(batch)?.id === job.id &&
      !sameRegion.some(entry => entry.items.some(item => item.id !== job.id && occupiesRunningHub(item, active)))
  }
  return !sameRegion.some(entry => {
    if (!entry.serial) return false
    const next = serialHead(entry)
    return entry.items.some(item => occupiesRunningHub(item, active)) ||
      (provider !== legacyProvider && next?.status === 'queued' && authorized(next.id))
  })
}

/** A failure or uncertain receipt revokes the remaining live authorization, but doesn't discard recipes. */
export function holdSerialAfter(queue: SeedanceQueue, id: string) {
  const owner = queue.batches.find(batch => batch.serial && batch.items.some(item => item.id === id))
  if (!owner) return queue
  const idx = owner.items.findIndex(item => item.id === id)
  return editBatchItems(queue, (item, batch) => batch.id === owner.id && batch.items.indexOf(item) > idx &&
    item.status === 'queued' && item.confirmation ? { ...item, confirmation: undefined } : item)
}

export function isRunningHubCapacityHold(item: BatchItem) {
  return item.status === 'failed' && item.failure === 'rejected' && !item.task && item.runningHubRejection?.code === 421
}

export function requeueRunningHubCapacity(queue: SeedanceQueue, id: string) {
  return editBatchItems(queue, (item, batch) => item.id === id && isRunningHubProvider(batchProvider(batch)) && isRunningHubCapacityHold(item)
    ? { ...withoutMilestones(item), status: 'queued', confirmation: undefined, error: undefined, failure: undefined, runningHubRejection: undefined, referenceBindings: undefined }
    : item)
}

export function authorizeBatchItems(queue: SeedanceQueue, ids: ReadonlySet<string>, confirmation: string) {
  if (queue.submissionPaused) return queue
  return editBatchItems(queue, (item) => ids.has(item.id) && item.status === 'queued' ? { ...item, confirmation } : item)
}

export function pauseBatchSubmissions(queue: SeedanceQueue) {
  return {
    ...editBatchItems(queue, (item) => item.status === 'preparing' || (item.status === 'queued' && item.confirmation)
      ? { ...withoutMilestones(item), status: 'queued', confirmation: undefined } : item),
    submissionPaused: true,
  }
}

export function advanceBatchSubmission(queue: SeedanceQueue, id: string, confirmation: string,
  patch: { status: 'preparing' } | { status: 'submitting'; referenceBindings?: BatchItem['referenceBindings'] },
) {
  if (queue.submissionPaused) return queue
  const expected = patch.status === 'preparing' ? 'queued' : 'preparing'
  return editBatchItems(queue, (item) => item.id === id && item.status === expected && item.confirmation === confirmation
    ? { ...item, ...patch, error: undefined, failure: undefined, runningHubRejection: undefined,
      milestones:taskStamp(item.milestones,Date.now(),patch.status==='preparing'?'prepare':'submit'),
      confirmation: patch.status === 'preparing' ? confirmation : undefined }
    : item)
}
