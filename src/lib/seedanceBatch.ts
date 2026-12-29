import { diskBlocked,type BatchFolder,type DiskState } from './batchDisk'
import { addReceipt, type Exposure, type SeriesRequest, type ShootLedger } from './shootProgress'
import { isRunningHubProvider, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import type { RunningHubTaskHandle } from '@/services/runningHub'
import type { SeedanceTaskHandle } from '@/services/seedance'
import type { GenerationSnapshot, RecipeState } from '@/types/gallery'
import type { BatchFailureKind, RunningHubSubmitDiagnostic } from '@/lib/generationFailure'
import { taskStamp, type TaskMilestones } from '@/lib/taskDiagnostics'
import { batchArchiveSelection, buildBatchArchive } from './batchArchive'
import { outputIsPrivate, type PrivacyMarks } from './manualPrivacy'

export const BATCH_COUNTS = [1, 2, 4, 8] as const
export const PHOTO_BATCH_LIMIT = 800
export function newSubmissionLimit(value:string):number|undefined|null {
  if (!value.trim()) return undefined
  const n=Number(value.trim())
  return /^[1-9][0-9]*$/.test(value.trim()) && n<=PHOTO_BATCH_LIMIT ? n : null
}
export function grantSize(total:number, limit?:number) {
  if(limit===undefined)return total
  if(!Number.isInteger(limit)||limit<1||limit>PHOTO_BATCH_LIMIT)throw new Error('无效的单次提交上限。')
  return Math.min(limit,total)
}

export interface PhotoBatchPlan {
  maxNew?: number
  shoot?: SeriesRequest
  saveToFolder?: boolean
  rows: Array<{ exposure?: Exposure; recipe: RecipeState; prompt: string; label: string; hair?: GenerationSnapshot['settings']['hair']; manualHair?:boolean }>
  serial: boolean
  hold: boolean
  title: string
}
// Keep the original IndexedDB key so existing Seedance batches survive the upgrade.
export const BATCH_STORAGE_KEY = 'pose_atlas_seedance_batch_v1'

export type BatchProvider = 'seedance' | RunningHubProvider
export const isBatchProvider = (value: unknown): value is BatchProvider => value === 'seedance' || isRunningHubProvider(value)
export const batchProvider = (batch: Pick<SeedanceBatch, 'snapshot'>): BatchProvider => {
  const provider = batch.snapshot.settings.activeProvider
  return isBatchProvider(provider) ? provider : 'seedance'
}

export interface BatchItem {
  exposure?: Exposure
  disk?: DiskState
  id: string
  status: 'queued' | 'preparing' | 'submitting' | 'running' | 'attention' | 'unknown' | 'done' | 'failed'
  // Only actionable while a live window also holds this confirmation.
  confirmation?: string
  /** Identifies the click that started an attempt; unlike confirmation it grants no permission. */
  attemptGroup?: string
  referenceBindings?: Array<{ nodeId: string; fieldName: string }>
  task?: SeedanceTaskHandle | RunningHubTaskHandle
  resultId?: string
  error?: string
  failure?: BatchFailureKind
  uploadAccess?: 401 | 403
  runningHubRejection?: RunningHubSubmitDiagnostic
  milestones?: TaskMilestones
  variant?: { snapshot: GenerationSnapshot; summary: string }
  /** Intentionally omitted before dispatch, not a failed or uncertain remote job. */
  skipped?: true
  /** Tracking was explicitly abandoned after a possible send. Never retry automatically. */
  abandoned?: true
}

export interface SeedanceBatch {
  folder?: BatchFolder
  id: string
  createdAt: number
  snapshot: GenerationSnapshot
  summary: string
  paused: boolean
  serial?: true
  director?: { title: string; shoot?: SeriesRequest }
  items: BatchItem[]
}

export interface SeedanceQueue {
  shoots?: ShootLedger
  batches: SeedanceBatch[]
  /** Legacy pause for receipt tracking; never set by the new submission pause. */
  paused: boolean
  submissionPaused?: boolean
  pauseEpoch?: number
}

/** Build every row before committing. Shared, immutable assets are cloned once, not
 * once per exposure (a repeated uploaded portrait can be several MiB). The prompt
 * and recipe envelope always belong to the individual exposure. */
export async function createPhotoBatch(plan: PhotoBatchPlan,
  capture: (recipe: RecipeState, prompt: string) => Promise<GenerationSnapshot>): Promise<SeedanceBatch> {
  if (!plan.rows.length || plan.rows.length > PHOTO_BATCH_LIMIT) throw new Error('写真批次需要 1–800 张。')
  const confirmation = plan.hold ? undefined : crypto.randomUUID()
  const allowed = plan.serial ? grantSize(plan.rows.length, plan.maxNew) : plan.rows.length
  const portraits = new Map<RecipeState['portrait'], RecipeState['portrait']>()
  const angles = new Map<RecipeState['characterAngles'], RecipeState['characterAngles']>()
  const costumes = new Map<RecipeState['costume'], RecipeState['costume']>()
  const poses = new Map<RecipeState['pose'], RecipeState['pose']>()
  const extras = new Map<RecipeState['extraImages'], RecipeState['extraImages']>()
  const items: BatchItem[] = []
  let sharedSettings: GenerationSnapshot['settings'] | undefined
  let first: BatchItem['variant']
  for (const { recipe, prompt, label, hair, manualHair, exposure } of plan.rows) {
    const { portrait, characterAngles, costume, pose, extraImages } = recipe
    const saved = await capture({
      ...recipe, workflowImages: {}, workflowImagesIdentity: undefined,
      portrait: portraits.has(portrait) ? null : portrait,
      characterAngles: angles.has(characterAngles) ? undefined : characterAngles,
      costume: costumes.has(costume) ? null : costume,
      pose: poses.has(pose) ? null : pose,
      extraImages: extras.has(extraImages) ? undefined : extraImages,
    }, prompt)
    if (!portraits.has(portrait)) portraits.set(portrait, saved.recipe.portrait)
    if (!angles.has(characterAngles)) angles.set(characterAngles, saved.recipe.characterAngles)
    if (!costumes.has(costume)) costumes.set(costume, saved.recipe.costume)
    if (!poses.has(pose)) poses.set(pose, saved.recipe.pose)
    if (!extras.has(extraImages)) extras.set(extraImages, saved.recipe.extraImages)
    // A first-row override must not become the default for every later exposure.
    sharedSettings ??= saved.settings
    const snapshot: GenerationSnapshot = {
      ...saved, settings: manualHair || hair ? {...sharedSettings,hair:manualHair?undefined:hair} : sharedSettings, models: first?.snapshot.models ?? saved.models,
      recipe: { ...saved.recipe, portrait: portraits.get(portrait) ?? null, characterAngles: angles.get(characterAngles),
        costume: costumes.get(costume) ?? null,
        pose: poses.get(pose) ?? null, extraImages: extras.get(extraImages) },
    }
    const summary = label.trim() || '写真 #' + (items.length + 1)
    const variant = { snapshot, summary }
    first ??= variant
    const grant=items.length<allowed?confirmation:undefined
    items.push({ id: crypto.randomUUID(), status: 'queued', confirmation:grant, attemptGroup:grant, variant, ...(exposure?{exposure}:{}) })
  }
  return {
    id: crypto.randomUUID(), createdAt: Date.now(), ...first!, paused: false, items,
    serial: plan.serial ? true : undefined, director: { title: plan.title.trim() || '写真计划', ...(plan.shoot?{shoot:plan.shoot}:{}) },
  }
}

/** Compare the user's rendered selection against the disk transaction, not a later
 * re-read. A pause/re-enable cycle invalidates outstanding confirmations too. */
export function checkBatchIntent(stored: SeedanceQueue, observed: SeedanceQueue, ids?: ReadonlySet<string>) {
  if ((stored.pauseEpoch ?? 0) !== (observed.pauseEpoch ?? 0)) throw new Error('暂停状态已改变，请重新确认提交。')
  if (!ids?.size) return
  const seen = new Map(observed.batches.flatMap(batch => batch.items.map(item => [item.id, item] as const)))
  let matched = 0
  for (const batch of stored.batches) for (const item of batch.items) {
    if (!ids.has(item.id)) continue
    const before = seen.get(item.id)
    if (before && before.status === item.status && before.confirmation === item.confirmation &&
      before.attemptGroup === item.attemptGroup && before.task?.taskId === item.task?.taskId) matched++
  }
  if (matched !== ids.size) throw new Error('所选任务已改变，请核对后重新确认。')
}

export function appendBatch(stored: SeedanceQueue, batch: SeedanceBatch, hold: boolean, observed = stored): SeedanceQueue {
  if (!hold) checkBatchIntent(stored, observed)
  if (!hold && stored.submissionPaused) throw new Error('新提交已暂停，请先允许新提交。')
  if (batch.serial && stored.batches.some(entry => batchProvider(entry) === batchProvider(batch) &&
    (entry.serial ? batchHasPending(entry) : entry.items.some(job => ['attention', 'unknown'].includes(job.status))))) {
    throw new Error('请先处理当前渠道的未完成任务，再开始循环。')
  }
  const shoots=addReceipt(stored.shoots,batch)
  // Recoverable failures are work, not a recent-results cache. A later run must
  // not silently evict the only copy of a rejected shot.
  const retained = (entry: SeedanceBatch) => batchHasPending(entry) || entry.items.some(diskBlocked) ||
    (isRunningHubProvider(batchProvider(entry)) && entry.items.some(isRunningHubCapacityHold))
  const finished = new Set(stored.batches.filter(entry => !retained(entry)).slice(-19))
  return { ...stored, ...(shoots?{shoots}:{}), paused: hold ? stored.paused : false,
    batches: [...stored.batches.filter(entry => retained(entry) || finished.has(entry)), batch] }
}

export type StoredSeedanceQueue = SeedanceQueue | SeedanceBatch
// A previous upload rejection belongs to that attempt, not the recipe.
const withoutAttemptDetails = ({milestones:_milestones, uploadAccess:_access, ...item}:BatchItem) => item

export function seedanceQueue(saved?: StoredSeedanceQueue | null): SeedanceQueue {
  return saved && 'batches' in saved ? saved : { batches: saved ? [saved] : [], paused: saved?.paused ?? false }
}

export function restoreBatch(batch: SeedanceBatch | undefined) {
  if (!batch) return null
  const interrupted = (batch.serial || batch.director) &&
    batch.items.some(item => item.status === 'preparing' || item.status === 'submitting' && !item.task)
  return {
    ...batch,
    items: batch.items.map((item): BatchItem =>
      item.task?.taskId && (item.status === 'unknown' || (item.status === 'failed' && item.failure === 'rejected' && !item.abandoned && !item.skipped && !item.resultId))
      ? { ...item, status: 'attention', confirmation: undefined, failure: undefined, runningHubRejection: undefined }
      : item.status === 'submitting'
      ? { ...item, status: item.task ? 'running' : 'unknown', confirmation: undefined }
      : item.status === 'preparing' ? { ...withoutAttemptDetails(item), status: 'queued', confirmation: undefined }
      : interrupted && item.status === 'queued' && item.confirmation ? { ...item, confirmation: undefined } : item),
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
  return batch.items.find(item => item.status !== 'done' && !item.skipped && !abandonedTracking(item))
}

export function abandonedTracking(item: BatchItem) {
  // Previous versions recorded only the message. A skipped shot was never submitted.
  return item.status === 'failed' && !item.skipped && (item.abandoned || item.error === '已放弃本地跟踪')
}

export function discardBatchTracking(queue: SeedanceQueue, id: string, observed = queue) {
  checkBatchIntent(queue, observed, new Set([id]))
  const edited = editBatchItems(queue, (item, batch) => {
    if (item.id !== id) return item
    if (item.status === 'queued' && (batch.serial || batch.director)) return skipUnsent(item)
    if (!['queued', 'attention', 'unknown'].includes(item.status) && !(queue.paused && item.status === 'running')) return item
    // Keep any receipt for diagnostics and duplicate-ID checks. This is not cancellation.
    return { ...item, status: 'failed', abandoned: true, confirmation: undefined, error: '已放弃本地跟踪', failure: undefined }
  })
  return edited !== queue && queue.batches.some(batch => batch.serial && batch.items.some(row => row.id === id && row.status !== 'queued'))
    ? holdSerialAfter(edited, id) : edited
}

/** A disk token alone is not permission: reloading the last window drops its live grants. */
export function authorizedQueueIds(queue: SeedanceQueue, live: ReadonlySet<string>) {
  const ids = new Set<string>()
  if (!queue.submissionPaused && !queue.paused) {
    for (const batch of queue.batches) for (const item of batch.items) {
      if (item.status === 'queued' && item.confirmation && live.has(item.confirmation)) ids.add(item.id)
    }
  }
  return ids
}

export class BatchPrivacyChanged extends Error {}

/** Include only the visible selection. Re-read privacy after the asynchronous ZIP build:
 * another window can change a reference, parent, job or result while images load. */
export async function verifiedBatchArchive(entries: ReturnType<typeof batchArchiveSelection>,
  readMarks: () => Promise<PrivacyMarks>, pack = buildBatchArchive) {
  const check = async () => {
    const marks = await readMarks()
    if (entries.some(({ result }) => outputIsPrivate(result, marks))) throw new BatchPrivacyChanged()
    return marks
  }
  const zip = await pack(entries, undefined, await check())
  await check()
  return zip
}

export function preparationKey(batch: SeedanceBatch, item: BatchItem) {
  return batch.director || batch.serial || item.variant ? item.id : batch.id
}

export function canSkipUnsent(item: BatchItem) {
  if (item.task || item.skipped || abandonedTracking(item)) return false
  return item.status === 'queued' || item.status === 'preparing' ||
    (item.status === 'failed' && !!item.failure && ['prepare', 'reference-layout', 'access'].includes(item.failure))
}

/** Keep terminal status compatible with the task drawer and desktop restart checks. */
export function skipUnsent(item: BatchItem): BatchItem {
  if (!canSkipUnsent(item)) return item
  return { ...withoutAttemptDetails(item), status: 'failed', skipped: true, confirmation: undefined, failure: undefined, error: '已放弃本地跟踪' }
}

export function skipBatchItem(stored: SeedanceQueue, id: string, observed: SeedanceQueue) {
  checkBatchIntent(stored, observed, new Set([id]))
  return editBatchItems(stored, (item, batch) => (batch.serial || batch.director) && item.id === id ? skipUnsent(item) : item)
}

/** A failed later lookup cannot turn an already fetched image into a billable retry. */
export function batchLookupFailure(options: { terminal: boolean; aborted: boolean; unsaved: boolean; download: boolean }):
  Pick<BatchItem, 'status' | 'failure'> {
  if (options.unsaved) return { status: 'attention', failure: 'save' }
  if (options.terminal) return { status: 'failed', failure: 'remote' }
  if (options.aborted) return { status: 'running', failure: undefined }
  return { status: 'attention', failure: options.download ? 'download' : 'query' }
}

function occupiesProvider(item: BatchItem, active: Pick<ReadonlySet<string>, 'has'>) {
  return active.has(item.id) || ['preparing', 'submitting', 'running', 'attention', 'unknown'].includes(item.status)
}

/** Only a saved result or an explicit pre-dispatch skip advances the serial batch. */
export function canDispatchBatchSubmission(queue: SeedanceQueue, batch: SeedanceBatch, job: BatchItem,
  active: Pick<ReadonlySet<string>, 'has'>, authorized: (id: string) => boolean, legacyProvider?: RunningHubProvider) {
  const provider = batchProvider(batch)
  const sameRegion = queue.batches.filter(entry => batchProvider(entry) === provider)
  if (batch.serial) {
    return provider !== legacyProvider && serialHead(batch)?.id === job.id &&
      !sameRegion.some(entry => entry.items.some(item => item.id !== job.id && occupiesProvider(item, active)))
  }
  return !sameRegion.some(entry => {
    if (!entry.serial) return false
    const next = serialHead(entry)
    return entry.items.some(item => occupiesProvider(item, active)) ||
      (provider !== legacyProvider && next?.status === 'queued' && authorized(next.id))
  })
}

/** A failure or uncertain receipt revokes the remaining live authorization, but doesn't discard recipes. */
export function holdSerialAfter(queue: SeedanceQueue, id: string) {
  const owner = queue.batches.find(batch => (batch.serial || batch.director) && batch.items.some(item => item.id === id))
  if (!owner) return queue
  const failed = owner.items.find(item => item.id === id)!
  const group = failed.attemptGroup ?? failed.confirmation
  // Parallel shoots may already have uploads in flight. Revoke the claim before they
  // can submit, but never reset an accepted or possibly accepted request.
  return editBatchItems(queue, (item, batch) => batch.id === owner.id && item.id !== id &&
    (owner.serial || !group || item.confirmation === group) &&
    (item.status === 'queued' || item.status === 'preparing') && item.confirmation
    ? { ...withoutAttemptDetails(item), status: 'queued', confirmation: undefined } : item)
}

export function isRunningHubCapacityHold(item: BatchItem) {
  return item.status === 'failed' && item.failure === 'rejected' && !item.task && !item.resultId && !item.abandoned &&
    !item.skipped && !item.confirmation && item.runningHubRejection?.code === 421
}

function unconfirmed(item: BatchItem): BatchItem {
  return { ...withoutAttemptDetails(item), status: 'queued', confirmation: undefined,
    error: undefined, failure: undefined, runningHubRejection: undefined, referenceBindings: undefined }
}

export function requeueRunningHubCapacity(queue: SeedanceQueue, id: string) {
  return editBatchItems(queue, (item, batch) => item.id === id && isRunningHubProvider(batchProvider(batch)) && isRunningHubCapacityHold(item)
    ? unconfirmed(item) : item)
}

// Only the exact visible set confirmed by the user. No grants and no background retry.
export function stageLimitedGroup(stored: SeedanceQueue, observed: SeedanceQueue, batchId: string, keys: readonly string[]) {
  const ids = new Set(keys)
  const before = observed.batches.find(b => b.id === batchId)
  const owner = stored.batches.find(b => b.id === batchId)
  if (!owner || !before || !ids.size || !isRunningHubProvider(batchProvider(owner)) ||
      batchProvider(before) !== batchProvider(owner) ||
      [before, owner].some(b => b.items.filter(i => ids.has(i.id) && isRunningHubCapacityHold(i)).length !== ids.size)) {
    throw new Error('限流任务已变化，请重新核对。')
  }
  checkBatchIntent(stored, observed, ids)
  return editBatchItems(stored, (item, b) => b.id === batchId && ids.has(item.id) ? unconfirmed(item) : item)
}

// Materialize a fixed list before sending. A skipped/rejected task never
// transfers its authorization to a different task beyond the selected prefix.
export function serialPrefix(batch:SeedanceBatch, limit?:number) {
  if(!batch.serial) return []
  const allowed=grantSize(batch.items.length,limit)
  const ids:string[]=[]
  for(const item of batch.items) {
    if(item.status==='done'||item.skipped||abandonedTracking(item))continue
    if(item.status!=='queued'||ids.length>=allowed)break
    ids.push(item.id)
  }
  return ids
}

export function authorizeBatchItems(queue: SeedanceQueue, ids: ReadonlySet<string>, confirmation: string, observed = queue) {
  if (queue.submissionPaused) return queue
  checkBatchIntent(queue, observed, ids)
  const claimedSerial = new Set<string>()
  // Do not leave a "selected" later serial row silently armed behind a gap.
  for (const batch of queue.batches) {
    if (!batch.serial) continue
    if (batch.items.some(item=>ids.has(item.id))) {
      // A smaller re-grant must revoke any previous queued tail, but may
      // not invalidate another window's intervening confirmation.
      checkBatchIntent(queue,observed,new Set(batch.items.filter(i=>i.status==='queued').map(i=>i.id)))
      claimedSerial.add(batch.id)
    }
    let blocked = false
    for (const item of batch.items) {
      if (item.status === 'done' || item.skipped || abandonedTracking(item)) continue
      if (item.status !== 'queued' || !ids.has(item.id)) blocked = true
      else if (blocked) throw new Error('请先处理当前轮，或明确跳过未提交的轮次。')
    }
  }
  return editBatchItems(queue, (item, batch) => ids.has(item.id) && item.status === 'queued'
    ? { ...item, confirmation, ...(batch.director ? { attemptGroup: confirmation } : {}) }
    : claimedSerial.has(batch.id) && item.status==='queued' && item.confirmation ? {...item,confirmation:undefined} : item)
}

export function pauseBatchSubmissions(queue: SeedanceQueue) {
  return {
    ...editBatchItems(queue, (item) => item.status === 'preparing' || (item.status === 'queued' && item.confirmation)
      ? { ...withoutAttemptDetails(item), status: 'queued', confirmation: undefined } : item),
    submissionPaused: true,
    pauseEpoch: (queue.pauseEpoch ?? 0) + 1,
  }
}

export function advanceBatchSubmission(queue: SeedanceQueue, id: string, confirmation: string,
  patch: { status: 'preparing' } | { status: 'submitting'; referenceBindings?: BatchItem['referenceBindings'] },
) {
  if (queue.submissionPaused) return queue
  const expected = patch.status === 'preparing' ? 'queued' : 'preparing'
  return editBatchItems(queue, (item) => item.id === id && item.status === expected && item.confirmation === confirmation
    ? { ...item, ...patch, ...(patch.status === 'submitting' ? { attemptGroup: confirmation } : {}),
      error: undefined, failure: undefined, uploadAccess: undefined, runningHubRejection: undefined,
      milestones:taskStamp(item.milestones,Date.now(),patch.status==='preparing'?'prepare':'submit'),
      confirmation: patch.status === 'preparing' ? confirmation : undefined }
    : item)
}
