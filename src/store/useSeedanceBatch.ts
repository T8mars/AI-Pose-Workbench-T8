import { submissionGate, submissionIntent, type Intent } from '@/lib/submitIntent'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { chooseBatchFolder, folderKey, mayWrite, diskBlocked, queueBatchImage, type DiskState } from '@/lib/batchDisk'
import { settingIssue } from '@/lib/characterCatalog'
import { checkPoseList, skippedPose } from '@/lib/poseSkips'
import { beginSubmission } from '@/lib/restartSafety'
import { jobIsPrivate, recipeIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { editBranchIssue } from '@/lib/editBranch'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { SERIAL_ROUNDS } from '@/lib/randomRecipe'
import { validPoseSequenceLength } from '@/lib/poseSequence'
import { GenerationResultUnavailable, ReferenceUploadAccessError, RunningHubReferenceLayoutError } from '@/lib/generationFailure'
import { taskStamp, type TaskMilestone } from '@/lib/taskDiagnostics'
import { conserveMemory, limitNewSubmissions, watchRuntime } from '@/lib/runtimeHealth'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  advanceBatchSubmission, appendBatch, authorizeBatchItems, authorizedQueueIds, batchProvider, BATCH_COUNTS, BATCH_STORAGE_KEY, discardBatchTracking,
  canDispatchBatchSubmission, checkBatchIntent, createPhotoBatch, editBatchItems, holdSerialAfter, isBatchProvider, nextBatchJob,
  batchLookupFailure, pauseBatchSubmissions, preparationKey, requeueRunningHubCapacity, stageLimitedGroup, restoreBatch, seedanceQueue, serialHead, grantSize, serialPrefix, skipBatchItem, skipUnsent,
  type BatchItem, type BatchProvider, type PhotoBatchPlan, type SeedanceBatch, type SeedanceQueue, type StoredSeedanceQueue,
} from '@/lib/seedanceBatch'
import { snapshotGeneration } from '@/lib/generationSnapshot'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { SEEDANCE_BASE_URL } from '@/lib/seedanceEndpoints'
import { stitchRecipeCanvas, type GenerationProgress } from '@/services/aiGenerator'
import { isRunningHubProvider, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import { prepareRunningHubGeneration, resumeRunningHubTask, RunningHubAppReadError, RunningHubReceiptConflict, RunningHubRejectedError, RunningHubTerminalError, submitRunningHubGeneration, type PreparedRunningHubGeneration } from '@/services/runningHub'
import { isSeedanceTaskId, prepareSeedanceGeneration, resumeSeedanceTask, SeedanceRejectedError, SeedanceTerminalError, submitSeedanceGeneration, type PreparedSeedanceGeneration } from '@/services/seedance'
import type { ApiConfig, GenerationHistoryItem, RecipeState } from '@/types/gallery'

type BatchCommand = {
  sourceIntent?: Intent
  director?: PhotoBatchPlan
  skipUnsent?: string
  create?: { count: number; recipe: RecipeState; prompt: string; hold?: boolean }
  serial?: Array<{ recipe: RecipeState; prompt: string }>
  fixedPoseSequence?: boolean
  resumeSerial?: string
  maxNew?: number
  stopSerial?: string
  retry?: string
  requeueLimited?: string
  stageLimited?: { batchId: string; ids: string[] }
  resume?: string
  saveFetched?: string
  recover?: { itemId: string; taskId: string }
  discard?: string
  submit?: string[]
  onAuthorized?: (ids: string[]) => void
  manual?: boolean
}
type Notice = { submit?: { ids: string[]; confirmation: string }; resume?: string[] }
type Preparation = { provider: 'seedance'; job: PreparedSeedanceGeneration } | PreparedRunningHubGeneration

export function useSeedanceBatch(config: ApiConfig, enabled: boolean, saveResult: (result: GenerationHistoryItem) => Promise<void>,
  policy: { safeMode: boolean; legacyProvider?: RunningHubProvider }) {
  const [queue, setQueue] = useState<SeedanceQueue>(() => seedanceQueue())
  const [busy, setBusy] = useState(false)
  const [enqueueing, setEnqueueing] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<Record<string, GenerationProgress>>({})
  // Already fetched raster data only. Do not depend on the same storage that failed,
  // and do not save vendor URLs or credentials in this rescue view.
  const [rescues, setRescues] = useState<Record<string, { taskId: string; provider: BatchProvider; image: string }>>({})
  const fetchedResults=useRef(new Map<string,{taskId:string;provider:BatchProvider;result:GenerationHistoryItem}>())
  function clearRescue(id: string) {
    fetchedResults.current.delete(id)
    setRescues(previous => {
      if (!(id in previous)) return previous
      const next = { ...previous }
      delete next[id]
      return next
    })
  }
  const savingDraft = useRef(false)
  const [claimIntent]=useState(()=>submissionGate())
  const [lastCreated,setLastCreated]=useState<string>()
  function claim(key:Intent){
    const result=claimIntent(key)
    if(!result)toast.info(t('已收到这次操作，没有重复提交。'))
    return result
  }
  const confirming = useRef(new Set<string>())
  const mounted = useRef(false)
  const channel = useRef<BroadcastChannel | null>(null)
  const tracking = useRef<AbortController | null>(null)
  const stopPreparations = useRef<(() => void) | null>(null)
  const eligible = useRef(new Map<string, Set<string>>())
  const [liveGrants, setLiveGrants] = useState(() => new Set<string>())
  const recoverable = useRef(new Set<string>())
  const revision = useRef(0)
  const wake = useRef<(() => void) | null>(null)
  const policyRef = useRef(policy)
  useEffect(() => { policyRef.current = policy }, [policy])
  const providerConfigs = useRef(config.providers)
  useEffect(() => { providerConfigs.current = config.providers }, [config.providers])
  const seedanceKey = config.providers.seedance.apiKey
  const domesticKey = config.providers['runninghub-cn'].apiKey
  const overseasKey = config.providers['runninghub-global'].apiKey

  const read = async () => seedanceQueue(await idbRead<StoredSeedanceQueue>(BATCH_STORAGE_KEY))

  async function update(change: (previous: SeedanceQueue) => SeedanceQueue) {
    let changed = false
    const next = seedanceQueue(await idbUpdate<StoredSeedanceQueue>(BATCH_STORAGE_KEY, (stored) => {
      const previous = seedanceQueue(stored)
      const next = change(previous)
      changed = next !== previous
      return next
    }))
    setQueue(next)
    if (changed) channel.current?.postMessage({})
    return next
  }

  async function patchItem(id: string, patch: Partial<BatchItem>, expected?: BatchItem['status'], confirmation?: string, event?:TaskMilestone) {
    let updated = false
    await update((previous) => {
      const next = editBatchItems(previous, (item) => {
        if (item.id !== id || (expected && item.status !== expected) || (confirmation && item.confirmation !== confirmation)) return item
        updated = true
        return { ...item, ...patch, ...(event?{milestones:taskStamp(item.milestones,Date.now(),event)}:{}) }
      })
      return updated && (patch.status === 'failed' || patch.status === 'unknown' || patch.status === 'attention') ? holdSerialAfter(next, id) : next
    })
    return updated
  }

  const permission=async()=>({marks:await readPrivacyMarks(),safeMode:policyRef.current.safeMode})

  // Folder failure is independent of generation failure: preserve the accepted
  // receipt and local history. Only revoke further *new* submissions.
  async function recordDisk(batch: SeedanceBatch, job: BatchItem, disk: DiskState) {
    const broken=diskBlocked({...job,disk})
    if(broken){
      eligible.current.clear()
      setLiveGrants(new Set())
      stopPreparations.current?.()
      setError('有成片未写入文件夹，已暂停新提交。请先补存，已有任务仍会跟踪。')
    }
    await update(stored=>{
      const next=editBatchItems(stored,(item,owner)=>owner.id===batch.id&&item.id===job.id &&
        owner.folder?.token===batch.folder?.token ? {...item,disk} : item)
      return broken&&!next.submissionPaused?pauseBatchSubmissions(next):next
    })
  }

  async function archiveOutput(batch:SeedanceBatch,job:BatchItem,image:GenerationHistoryItem) {
    if(!batch.folder)return
    const state=await queueBatchImage(batch,job,image,permission)
    await recordDisk(batch,job,state)
    return state
  }

  async function checkFolder(batchId:string){
    const batch=(await read()).batches.find(b=>b.id===batchId)
    if(!batch?.folder||!window.batchOutput)throw Error('请在原桌面版检查成片目录。')
    const result=await window.batchOutput.audit(folderKey(batch))
    if(!result.verified)throw Error('无法访问原成片目录，请检查磁盘和权限。')
    const ok=new Set(result.verified)
    const before=new Map(batch.items.map(item=>[item.id,item]))
    await update(stored=>editBatchItems(stored,(item,owner)=>{
      const observed=before.get(item.id)
      if(owner.id!==batchId||!observed||observed.disk!==item.disk||observed.status!==item.status||
          item.disk==='excluded'||owner.folder?.token!==batch.folder?.token)return item
      if(ok.has(item.id))return {...item,disk:'saved'}
      return item.disk==='saved'||item.status==='done'&&!item.skipped&&!item.abandoned&&!item.disk
        ? {...item,disk:'missing'} : item
    }))
    return ok.size
  }

  // A save-only retry must never traverse prepare / submit / retry. If history
  // evicted the bitmap, query the existing remote receipt at the user's request.
  async function repairFolder(batchId:string,id:string,local?:GenerationHistoryItem) {
    const batch=(await read()).batches.find(b=>b.id===batchId)
    const job=batch?.items.find(i=>i.id===id)
    if(!batch?.folder||!job||job.status!=='done'||!diskBlocked(job)||!window.batchOutput)
      throw Error('请先核对批次和本机成片状态。')
    if(!await mayWrite(batch,job,local,permission))throw Error('当前隐私或安全设置不允许外存这张成片。')
    let image=local
    if(!image) {
      const task=job.task
      if(!task||task.provider!==batchProvider(batch))throw Error('缺少历史原图和原任务编号，未重新生成。')
      const apiKey=providerConfigs.current[task.provider].apiKey.trim()
      if(!apiKey)throw Error('请配置原渠道密钥后再查原任务。')
      const signal=AbortSignal.timeout(120000)
      const result=task.provider==='seedance'
        ?await resumeSeedanceTask({task,apiKey,signal})
        :await resumeRunningHubTask({task,apiKey,signal})
      const snapshot=job.variant?.snapshot??batch.snapshot
      image={id,batchId,createdAt:Date.now(),imageUrl:result.imageUrl,model:result.modelUsed,provider:result.providerUsed,
        prompt:snapshot.prompt,recipeSummary:job.variant?.summary??batch.summary,snapshot}
    }
    const state=await archiveOutput(batch,job,image)
    if(state!=='saved')throw Error('补存未完成，请检查目标文件和目录。没有重新生成。')
    setError('')
  }

  function requestWork(notice: Notice = {}) {
    const grant = notice.submit?.confirmation
    if (grant) setLiveGrants(previous => new Set(previous).add(grant))
    if (notice.submit) for (const id of notice.submit.ids) {
      const tokens = eligible.current.get(id) ?? new Set<string>()
      tokens.add(notice.submit.confirmation)
      eligible.current.set(id, tokens)
    }
    for (const id of notice.resume ?? []) recoverable.current.add(id)
    revision.current++
    wake.current?.()
    if (!mounted.current || !enabled || !ready || ![seedanceKey, domesticKey, overseasKey].some((key) => key.trim()) || tracking.current) return
    void pump()
  }

  function announce(notice: Notice = {}) {
    channel.current?.postMessage(notice)
    requestWork(notice)
  }

  async function pump() {
    if (!navigator.locks) { setError('当前浏览器不支持安全的跨页面任务锁，请使用最新版 Chrome 或 Edge。'); return }
    const controller = new AbortController()
    const { signal } = controller
    tracking.current = controller
    let checked = revision.current
    try {
      await navigator.locks.request(BATCH_STORAGE_KEY, { signal }, async () => {
        if (signal.aborted) return
        setBusy(true)
        // Only the lock owner may interpret in-progress states as abandoned.
        await update((stored) => stored.batches.some((batch) => batch.items.some((item) => item.status === 'preparing' || item.status === 'submitting')) ? ({
          ...stored, batches: stored.batches.map((batch) => restoreBatch(batch)!),
        }) : stored)
        const active = new Map<string, Promise<void>>()
        const preparations = new Map<string, { apiKey: string; controller: AbortController; work: Promise<Preparation> }>()
        stopPreparations.current = () => {
          for (const { controller } of preparations.values()) controller.abort()
          preparations.clear()
        }
        const attempted = new Set<string>()

        const prepare = (batch: SeedanceBatch, item: BatchItem, apiKey: string) => {
          const cacheKey = preparationKey(batch, item)
          const cached = preparations.get(cacheKey)
          if (cached?.apiKey === apiKey) return cached.work
          {
            cached?.controller.abort()
            const preparation = new AbortController()
            const uploadSignal = AbortSignal.any([signal, preparation.signal])
            const snapshot = item.variant?.snapshot ?? batch.snapshot
            const { recipe, prompt } = snapshot
            const provider = batchProvider(batch)
            const providers = providerConfigs.current
            const pending: Promise<Preparation> = provider === 'seedance'
              ? prepareSeedanceGeneration({
                recipe, prompt,
                config: { ...config, ...snapshot.settings, providers: {
                  ...providers, seedance: { ...providers.seedance, model: snapshot.models.seedance.model },
                } },
                signal: uploadSignal,
                prepareStitchedSheet: snapshot.settings.sendStitchedSheet ? () => stitchRecipeCanvas(recipe) : undefined,
              }).then((job) => ({ provider: 'seedance', job }))
              : prepareRunningHubGeneration({ provider, recipe, prompt, apiKey, signal: uploadSignal })
            const work = pending.catch((failure) => {
              if (preparations.get(cacheKey)?.controller === preparation) preparations.delete(cacheKey)
              throw failure
            })
            preparations.set(cacheKey, { apiKey, controller: preparation, work })
            return work
          }
        }

        const execute = async (batch: SeedanceBatch, job: BatchItem) => {
          let remote = job.task
          const provider = batchProvider(batch)
          const snapshot = job.variant?.snapshot ?? batch.snapshot
          const summary = job.variant?.summary ?? batch.summary
          async function ensureSafeSerialRecipe() {
            const marks=await readPrivacyMarks()
            // A critical sample can arrive while an upload or a storage write
            // is in flight. Stop before dispatch, never discard a known receipt.
            if(limitNewSubmissions())throw new DOMException('Memory pressure','MemoryQueueStop')
            if (jobIsPrivate(job.id,snapshot.recipe,marks)) {
              const message='私密队列项仅保存在本机；没有上传或重新提交。'
              setError(message)
              throw new DOMException(message,'PrivateQueueStop')
            }
            if (skippedPose(snapshot.recipe.pose)) {
              const message = '此视角已跳过，请换一个或在动作姿势库中恢复。'
              setError(message)
              throw new DOMException(message,'PrivateQueueStop')
            }
            const setting = settingIssue(snapshot.recipe,provider,snapshot.settings.sendStitchedSheet)
            if (setting) throw new Error(setting)
            const sourceIssue = editBranchIssue(snapshot.recipe, { ...config, ...snapshot.settings }, snapshot.prompt)
            if (sourceIssue) throw new Error(sourceIssue)
            if (!policyRef.current.safeMode) return
            if (recipeHasRestrictedReference(snapshot.recipe)) {
              const message = '当前安全模式限制了队列中的参考图；没有提交。'
              setError(message)
              throw new Error(message)
            }
          }
          const apiKey = providerConfigs.current[provider].apiKey.trim()
          if (!apiKey) return
          let sendingClaimed = false
          let sending = false
          let unsavedImage: string | undefined
          let fetched: GenerationHistoryItem | undefined
          let imageSaved = false
          let releaseSubmission: (() => void) | undefined
          try {
            if (!remote) {
              releaseSubmission = await beginSubmission()
              if (!releaseSubmission && !signal.aborted && job.confirmation) {
                await patchItem(job.id, { confirmation: undefined }, 'queued', job.confirmation)
                setError('正在安全重启，暂不提交新任务。')
                return
              }
              if (!releaseSubmission || signal.aborted || !job.confirmation) return
              const confirmation = job.confirmation
              let advanced = false
              await update((stored) => {
                const next = advanceBatchSubmission(stored, job.id, confirmation, { status: 'preparing' })
                advanced = stored !== next
                return next
              })
              if (!advanced) return
              await ensureSafeSerialRecipe()
              const prepared = await prepare(batch, job, apiKey)
              signal.throwIfAborted()
              await ensureSafeSerialRecipe()
              await update((stored) => {
                const next = advanceBatchSubmission(stored, job.id, confirmation, {
                  status: 'submitting',
                  referenceBindings: prepared.provider === 'seedance' ? undefined : prepared.payload.nodeInfoList.slice(1).map(({ nodeId, fieldName }) => ({ nodeId, fieldName })),
                })
                sendingClaimed = stored !== next
                return next
              })
              if (!sendingClaimed) return
              signal.throwIfAborted()
              await ensureSafeSerialRecipe()
              sending = true
              remote = prepared.provider === 'seedance'
                ? await submitSeedanceGeneration(prepared.job, apiKey, signal)
                : await submitRunningHubGeneration(prepared, apiKey, signal)
              await patchItem(job.id, { status: 'running', task: remote },undefined,undefined,'receipt')
              releaseSubmission()
            } else if (job.status === 'attention') {
              if (!(await patchItem(job.id, { status: 'running', error: undefined, failure: undefined }, 'attention'))) return
            }
            const onProgress = (value: GenerationProgress) => setProgress((previous) => ({ ...previous, [job.id]: value }))
            // History diagnostics do not preclude a legitimate read when storage is low.
            await patchItem(job.id, {},'running',undefined,'query').catch(()=>{})
            signal.throwIfAborted()
            const result = remote.provider === 'seedance'
              ? await resumeSeedanceTask({ task: remote, apiKey, signal, onProgress })
              : await resumeRunningHubTask({ task: remote, apiKey, signal, onProgress })
            signal.throwIfAborted()
            unsavedImage = result.imageUrl
            fetched = { id: job.id, batchId: batch.id, createdAt: Date.now(), imageUrl: result.imageUrl, sourceImageUrl: result.sourceImageUrl, model: result.modelUsed,
              provider: result.providerUsed, prompt: snapshot.prompt, recipeSummary: summary, snapshot }
            await patchItem(job.id, {},'running',undefined,'result').catch(()=>{})
            await archiveOutput(batch,job,fetched)
            await saveResult(fetched)
            imageSaved = true
            clearRescue(job.id)
            await patchItem(job.id, { status: 'done', resultId: job.id, error: undefined, failure: undefined },undefined,undefined,'save')
          } catch (failure) {
            // Persist bounded numeric diagnostics only, never vendor messages, URLs, keys or request data.
            if (sending && failure instanceof RunningHubReceiptConflict) {
              await patchItem(job.id, { status: 'attention', task: failure.task, failure: 'query', error: undefined,
                confirmation: undefined, runningHubRejection: undefined }, 'submitting', undefined, 'receipt')
            } else if (remote) {
              if (unsavedImage && !imageSaved) {
                const raster = unsavedImage
                if (fetched && /^data:image\/(?:png|jpeg|webp|gif|avif);base64,/.test(raster)) {
                  const receipt = { taskId: remote.taskId, provider: remote.provider }
                  fetchedResults.current.set(job.id, { ...receipt, result: fetched })
                  setRescues(previous => ({ ...previous, [job.id]: { ...receipt, image: raster } }))
                }
                // Even when the queue's small status update also fails, revoke this
                // window's authorizations for all later rows of this serial batch.
                if (batch.serial || batch.director) {
                  const group = job.confirmation ?? job.attemptGroup
                  for (const item of batch.items) {
                    if (batch.serial || !group) eligible.current.delete(item.id)
                    else eligible.current.get(item.id)?.delete(group)
                  }
                }
              }
              const terminal = failure instanceof SeedanceTerminalError || failure instanceof RunningHubTerminalError
              const local = fetchedResults.current.get(job.id)
              const unsaved = job.failure === 'save' || (!imageSaved && Boolean(unsavedImage)) ||
                (local?.taskId === remote.taskId && local.provider === remote.provider)
              await patchItem(job.id, { task: remote, error: undefined, ...batchLookupFailure({
                terminal, aborted: signal.aborted, unsaved, download: failure instanceof GenerationResultUnavailable,
              }) })
            } else if (sending && !(failure instanceof SeedanceRejectedError || failure instanceof RunningHubRejectedError)) {
              await patchItem(job.id, { status: 'unknown', error: undefined, failure: undefined })
            } else if (signal.aborted || (failure instanceof DOMException && (failure.name==='PrivateQueueStop'||failure.name==='MemoryQueueStop'))) {
              if (sendingClaimed) await patchItem(job.id, { status: 'queued', referenceBindings: undefined,milestones:undefined }, 'submitting')
              else if (job.confirmation) await patchItem(job.id, { status: 'queued', confirmation: undefined,milestones:undefined }, 'preparing', job.confirmation)
            } else {
              const uploadAccess = !sending && failure instanceof ReferenceUploadAccessError ? failure.status : undefined
              await patchItem(job.id, { status: 'failed', error: undefined, confirmation: undefined, uploadAccess,
                runningHubRejection: sending && failure instanceof RunningHubRejectedError ? failure.diagnostic : undefined,
                failure: sending ? 'rejected'
                : uploadAccess || failure instanceof RunningHubAppReadError ? 'access' : failure instanceof RunningHubReferenceLayoutError ? 'reference-layout' : 'prepare' }, sendingClaimed ? 'submitting' : 'preparing',
                sendingClaimed ? undefined : job.confirmation)
            }
          } finally {
            if (batch.serial || batch.director) preparations.delete(job.id)
            releaseSubmission?.()
            setProgress((previous) => {
              if (!(job.id in previous)) return previous
              const next = { ...previous }
              delete next[job.id]
              return next
            })
          }
        }

        try {
          while (!signal.aborted) {
            checked = revision.current
            const disk = await read()
            setQueue(disk)
            if (disk.paused) { controller.abort(); break }
            const items = disk.batches
              .filter((batch) => providerConfigs.current[batchProvider(batch)].apiKey.trim())
              .flatMap((batch) => batch.items)
            const pairs = new Map(disk.batches.flatMap(batch => batch.items.map(item => [item.id, { batch, item }] as const)))
            // A continuous run can outlive many completed batches. Keep an
            // upload only while a confirmed sibling can still reuse it.
            if (preparations.size) {
              const inUse = new Set<string>()
              for (const { batch, item } of pairs.values()) {
                if (item.status === 'preparing' || (item.status === 'queued' && item.confirmation))
                  inUse.add(preparationKey(batch, item))
              }
              for (const key of preparations.keys()) if (!inUse.has(key)) preparations.delete(key)
            }
            const authorized = (id: string) => {
              const token = pairs.get(id)?.item.confirmation
              return !disk.submissionPaused && !!token && !!eligible.current.get(id)?.has(token)
            }
            const job = nextBatchJob(items, active, attempted, { has: (id) => {
              const pair = pairs.get(id)
              // Pressure affects new work only. Known task IDs are still polled first.
              return !limitNewSubmissions() && (!conserveMemory() || active.size === 0) && !!pair && authorized(id) &&
                canDispatchBatchSubmission(disk, pair.batch, pair.item, active, authorized, policyRef.current.legacyProvider)
            } }, recoverable.current)
            if (job) {
              const batch = disk.batches.find((entry) => entry.items.includes(job))!
              const tokens = eligible.current.get(job.id)
              if (job.confirmation) tokens?.delete(job.confirmation)
              if (!tokens?.size) eligible.current.delete(job.id)
              recoverable.current.delete(job.id)
              attempted.add(job.id)
              active.set(job.id, execute(batch, job).catch(() => {
                setError('任务记录保存失败。请刷新核对任务编号，不要重复提交。')
                controller.abort()
              }).finally(() => {
                active.delete(job.id)
                if (!signal.aborted) revision.current++
                wake.current?.()
              }))
              continue
            }
            if (checked !== revision.current) continue
            if (!active.size) break
            // Only one waiter: repeatedly racing all active jobs leaves a new
            // promise reaction attached to every slow request at every wake-up.
            await new Promise<void>((resolve) => { wake.current = resolve })
            wake.current = null
          }
        } finally {
          await Promise.all(active.values())
        }
      })
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : '无法处理批次')
    } finally {
      wake.current = null
      stopPreparations.current = null
      tracking.current = null
      setBusy(false)
      if (checked !== revision.current) requestWork()
    }
  }

  async function drive(command: BatchCommand = {}): Promise<boolean | void> {
    if (!enabled || !ready) return
    if (limitNewSubmissions() && (command.serial || command.director && !command.director.hold ||
      command.create && !command.create.hold || command.retry || command.submit || command.resumeSerial)) {
      setError('内存压力过高，已暂停新提交。已有任务仍可查询。')
      return false
    }
    // Two clicks in one frame can arrive before React disables the button.
    // Avoid blocking unrelated pages, other jobs or receipt queries.
    const claims = command.submit ?? (command.retry ? [command.retry] : [])
    if (claims.some(id => confirming.current.has(id))) return
    for (const id of claims) confirming.current.add(id)
    setError('')
    try {
      if (command.saveFetched) {
        const id=command.saveFetched
        const local=fetchedResults.current.get(id)
        if (!local || !navigator.locks) throw new Error('本窗口没有可保存的成片，请按原编号查询。')
        await navigator.locks.request(BATCH_STORAGE_KEY,{ifAvailable:true},async lock=>{
          if (!lock) throw new Error('另一个窗口正在处理任务，请稍后再补保存。')
          const stored=await read()
          const batch=stored.batches.find(row=>row.items.some(item=>item.id===id))
          const item=batch?.items.find(row=>row.id===id)
          if (!batch || !item || !(item.status==='attention' || (item.status==='failed' && item.failure==='remote')) ||
            item.task?.taskId!==local.taskId || item.task.provider!==local.provider) {
            throw new Error('原任务已变更，请先核对当前状态。')
          }
          const marks=await readPrivacyMarks()
          const recipe=(item.variant?.snapshot??batch.snapshot).recipe
          if (policyRef.current.safeMode && (jobIsPrivate(id,recipe,marks)||recipeHasRestrictedReference(recipe))) {
            throw new Error('当前安全模式隐藏此成片。')
          }
          await archiveOutput(batch,item,local.result)
          try { await saveResult(local.result) }
          catch { throw new Error('本机仍无法保存，已有成片保留在本窗口。') }
          if(await patchItem(id,{status:'done',resultId:id,error:undefined,failure:undefined},item.status,undefined,'save'))clearRescue(id)
        })
        return
      }
      if (command.stopSerial || command.skipUnsent) {
        await update(stored => command.skipUnsent ? skipBatchItem(stored, command.skipUnsent, queue) :
          editBatchItems(stored, (item, batch) => (batch.serial || batch.director) && batch.id === command.stopSerial &&
            (item.status === 'queued' || item.status === 'preparing') ? skipUnsent(item) : item))
        requestWork()
        return
      }
      if (command.resumeSerial) {
        const batch = queue.batches.find(entry => entry.serial && entry.id === command.resumeSerial)
        if (batch && serialHead(batch)?.status === 'queued') {
          await drive({ submit: serialPrefix(batch,command.maxNew) })
        }
        return
      }
      if (command.director) {
        const provider = config.activeProvider
        const plan = command.director
        checkPoseList(plan.rows.map(row => row.recipe.pose))
        if (savingDraft.current) return
        if (!isBatchProvider(provider)) throw new Error('写真批次支持真真 AI 和 RunningHub。')
        if (!plan.hold && !config.providers[provider].apiKey.trim()) throw new Error('请先配置当前渠道的 API Key。')
        if (plan.serial && policyRef.current.legacyProvider === provider) throw new Error('请先处理当前渠道的旧任务。')
        savingDraft.current = true
        setEnqueueing(true)
        let release: (() => void) | undefined
        try {
          if (!plan.hold) {
            release = await beginSubmission()
            if (!release) throw new Error('正在安全重启，暂不提交新任务。')
          }
          const marks = await readPrivacyMarks()
          for (const { recipe } of plan.rows) {
            if (recipeIsPrivate(recipe, marks) || (policyRef.current.safeMode && recipeHasRestrictedReference(recipe))) {
              throw new Error('写真计划包含私密或当前受限素材；没有提交。')
            }
            if (recipe.editBranch?.target === 'mask') throw new Error('局部修图不支持写真批次。')
          }
          const batch = await createPhotoBatch(plan, (recipe, prompt) =>
            snapshotGeneration(recipe, config, prompt, { keepRemoteReferences: plan.hold }))
          if(plan.saveToFolder)batch.folder=await chooseBatchFolder(batch)
          await update(stored => appendBatch(stored, batch, plan.hold, queue))
          setLastCreated(batch.id)
          const confirmation = batch.items[0].confirmation
          if (confirmation) announce({ submit: { ids: batch.items.filter(item=>item.confirmation===confirmation).map(item => item.id), confirmation } })
          return true
        } finally {
          release?.()
          savingDraft.current = false
          setEnqueueing(false)
        }
      }
      if (command.serial) {
        const provider = config.activeProvider
        if (!isRunningHubProvider(provider) || savingDraft.current) return
        if (!config.providers[provider].apiKey.trim()) throw new Error('请先配置对应地区的 RunningHub API Key')
        if (policyRef.current.legacyProvider === provider) throw new Error('请先处理当前 RunningHub 任务，再开始循环。')
        const entries = command.serial
        const size=grantSize(entries.length,command.maxNew)
        checkPoseList(entries.map(row => row.recipe.pose))
        if (!(command.fixedPoseSequence ? validPoseSequenceLength(entries.length) : SERIAL_ROUNDS.some(n => n === entries.length))) throw new Error('无效的循环生成设置')
        const settle=claim(command.sourceIntent??entries.flatMap(row=>submissionIntent(config,row.recipe,row.prompt,size,false,'serial')))
        if(!settle)return false
        let created=false
        savingDraft.current = true
        setEnqueueing(true)
        let release: (() => void) | undefined
        try {
          release = await beginSubmission()
          if (!release) throw new Error('正在安全重启，暂不提交新任务。')
          const variants = await Promise.all(entries.map(async ({ recipe, prompt }) => ({
            snapshot: await snapshotGeneration({ ...recipe, workflowImages: {}, workflowImagesIdentity: undefined }, config, prompt),
            summary: [recipe.portrait?.标题, recipe.costume?.服装名称, recipe.pose?.姿势名称].filter(Boolean).join(' + ') || '自定义合成',
          })))
          const [first] = variants
          const confirmation = crypto.randomUUID()
          const batch: SeedanceBatch = {
            id: crypto.randomUUID(), createdAt: Date.now(), serial: true, paused: false,
            ...first, items: variants.map((variant, i) => ({
              id: crypto.randomUUID(), status: 'queued', confirmation:i<size?confirmation:undefined, ...(i > 0 ? { variant } : {}),
            })),
          }
          await update(stored => appendBatch(stored, batch, false, queue))
          created=true
          setLastCreated(batch.id)
          announce({ submit: { ids: batch.items.filter(item=>item.confirmation===confirmation).map(item => item.id), confirmation } })
        } finally {
          release?.()
          settle(created)
          savingDraft.current = false
          setEnqueueing(false)
        }
        return
      }
      if (command.create) {
        const provider = config.activeProvider
        if (!isBatchProvider(provider) || savingDraft.current) return
        const { count, recipe, prompt, hold } = command.create
        checkPoseList([recipe.pose])
        if (!hold && !config.providers[provider].apiKey.trim()) {
          setError(provider === 'seedance' ? '请先配置真真 AI 的 API Key' : '请先配置对应地区的 RunningHub API Key')
          return
        }
        const settle=claim(submissionIntent(config,recipe,prompt,count,hold))
        if(!settle)return false
        let created=false
        savingDraft.current = true
        setEnqueueing(true)
        let release: (() => void) | undefined
        try {
          if (!hold) {
            release = await beginSubmission()
            if (!release) { setError('正在安全重启，暂不提交新任务。'); return }
          }
          if (!BATCH_COUNTS.some((option) => option === count)) throw new Error('生成数量无效')
          const snapshot = await snapshotGeneration({ ...recipe, workflowImages: {}, workflowImagesIdentity: undefined }, config, prompt, { keepRemoteReferences: hold })
          const confirmation = hold ? undefined : crypto.randomUUID()
          const batch: SeedanceBatch = {
            id: crypto.randomUUID(), createdAt: Date.now(), snapshot, paused: false,
            summary: [recipe.portrait?.标题, recipe.costume?.服装名称, recipe.pose?.姿势名称].filter(Boolean).join(' + ') || '自定义合成',
            items: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), status: 'queued', confirmation })),
          }
          await update(stored => appendBatch(stored, batch, Boolean(hold), queue))
          created=true
          setLastCreated(batch.id)
          if (confirmation) announce({ submit: { ids: batch.items.map((item) => item.id), confirmation } })
        } finally {
          release?.()
          settle(created)
          savingDraft.current = false
          setEnqueueing(false)
        }
        return
      }
      if (command.submit) {
        const diskMarks=await readPrivacyMarks()
        const ids = new Set(command.submit)
        const confirmation = crypto.randomUUID()
        const next = await update((stored) => {
          if (stored.submissionPaused) throw new Error('新提交已暂停，请先允许新提交。')
          if (stored.batches.some((batch) => !providerConfigs.current[batchProvider(batch)].apiKey.trim() &&
            batch.items.some((item) => item.status === 'queued' && ids.has(item.id)))) throw new Error('请先配置所选任务对应渠道的 API Key。')
          for (const batch of stored.batches) checkPoseList(batch.items.map(item =>
            ids.has(item.id) && item.status === 'queued' ? (item.variant?.snapshot ?? batch.snapshot).recipe.pose : null))
          const allowed = new Set([...ids].filter(id=>{
            const batch=stored.batches.find(row=>row.items.some(item=>item.id===id))
            const row=batch?.items.find(item=>item.id===id)
            return !row || !batch || !jobIsPrivate(id,(row.variant?.snapshot??batch.snapshot).recipe,diskMarks)
          }))
          if (allowed.size !== ids.size) throw new Error('私密队列项仅保存在本机；没有上传或重新提交。')
          const authorized = authorizeBatchItems(stored, ids, confirmation, queue)
          return authorized !== stored && authorized.paused ? { ...authorized, paused: false } : authorized
        })
        const authorized = next.batches.flatMap((batch) => batch.items.filter((item) => item.confirmation === confirmation).map((item) => item.id))
        if (authorized.length) {
          announce({ submit: { ids: authorized, confirmation } })
          command.onAuthorized?.(authorized)
        }
        return
      }
      if (command.stageLimited) {
        const { batchId, ids } = command.stageLimited
        await update(stored => stageLimitedGroup(stored, queue, batchId, ids))
        return
      }
      if (command.requeueLimited) {
        const id = command.requeueLimited
        // Saving locally is not authorization to submit. Do not call announce with a submission.
        await update((stored) => requeueRunningHubCapacity(stored, id))
        return
      }
      if (command.discard) {
        const id = command.discard
        const next = await update(stored => discardBatchTracking(stored, id, queue))
        if (next.batches.some(batch => batch.items.some(item => item.id === id && item.abandoned))) clearRescue(id)
        requestWork()
        return
      }
      const id = command.retry || command.recover?.itemId
      let edited = false
      const confirmation = command.retry && crypto.randomUUID()
      const next = await update((stored) => ({
        ...stored, paused: command.manual ? false : stored.paused,
        batches: stored.batches.map((batch) => ({
          ...batch, items: batch.items.map((item) => {
            if (item.id !== id) return item
            if (command.retry && item.status === 'failed' && !item.error?.startsWith('已放弃')) {
              checkPoseList([(item.variant?.snapshot ?? batch.snapshot).recipe.pose])
              checkBatchIntent(stored, queue, new Set([item.id]))
              const local = fetchedResults.current.get(item.id)
              if (local && item.task?.taskId === local.taskId && item.task.provider === local.provider) {
                throw new Error('成片暂存在本窗口。请先另存，关闭页面后只能按原任务查询。')
              }
              if (stored.submissionPaused) throw new Error('新提交已暂停，请先允许新提交。')
              if (!providerConfigs.current[batchProvider(batch)].apiKey.trim()) throw new Error('请先配置所选任务对应渠道的 API Key。')
              edited = true
              return { ...item, status: 'queued', confirmation, attemptGroup: confirmation, error: undefined, failure: undefined, uploadAccess: undefined, runningHubRejection: undefined, task: undefined, resultId: undefined, referenceBindings: undefined,milestones:undefined }
            }
            if (command.recover && item.status === 'unknown') {
              const { taskId } = command.recover
              const provider = batchProvider(batch)
              if (!(provider === 'seedance' ? isSeedanceTaskId(taskId) : isRunningHubTaskId(taskId)) ||
                stored.batches.some((row) => row.items.some((job) => job.task?.provider === provider && job.task.taskId === taskId))) {
                throw new Error('任务编号无效或已经存在')
              }
              const submittedAt = Date.now()
              const task = provider === 'seedance'
                ? { provider, taskId, baseUrl: SEEDANCE_BASE_URL, model: batch.snapshot.models.seedance.model, submittedAt } as const
                : { provider, taskId, baseUrl: RUNNINGHUB_APPS[provider].origin, model: RUNNINGHUB_MODEL_NAME, submittedAt }
              return { ...item, status: 'running', error: undefined, failure: undefined, task,milestones:taskStamp(item.milestones,Date.now(),'receipt') }
            }
            return item
          }),
        })),
      }))
      const items = next.batches.flatMap((batch) => batch.items)
      announce({
        submit: command.retry && edited && confirmation ? { ids: [command.retry], confirmation } : undefined,
        resume: command.recover ? [command.recover.itemId] : command.manual && !id
          ? items.filter((item) => item.status === 'attention' && (!command.resume || command.resume === item.id)).map((item) => item.id) : [],
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法处理批次')
      if(command.director?.saveToFolder)throw failure
    } finally {
      for (const id of claims) confirming.current.delete(id)
    }
  }

  async function setSubmissionPaused(paused: boolean) {
    try {
      await update(previous => {
        if (paused) return pauseBatchSubmissions(previous)
        checkBatchIntent(previous, queue)
        return { ...previous, submissionPaused: false }
      })
      if (paused) { eligible.current.clear(); setLiveGrants(new Set()); stopPreparations.current?.() }
      requestWork()
    } catch { setError('暂停状态保存失败，任务编号仍可查询。') }
  }

  const protectQueue = useEffectEvent(() => {
    if (limitNewSubmissions() && ready && !queue.submissionPaused && (eligible.current.size || queue.batches.some(b=>b.items.some(i=>i.status==='preparing')))) {
      void setSubmissionPaused(true)
    }
  })
  useEffect(() => watchRuntime(protectQueue),[])
  const onNotice = useEffectEvent((notice: Notice) => {
    void read().then((next) => {
      setQueue(next)
      if (next.submissionPaused) stopPreparations.current?.()
      if (next.paused) { tracking.current?.abort(); wake.current?.() }
      else if (notice.submit || notice.resume?.length || next.batches.some((batch) => batch.items.some((item) => item.status === 'running'))) requestWork(notice)
    }).catch(() => setError('无法读取批次记录，请恢复浏览器存储后刷新。'))
  })
  useEffect(() => {
    mounted.current = true
    let disposed = false
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(BATCH_STORAGE_KEY) : null
    channel.current = bus
    if (bus) bus.onmessage = (event: MessageEvent<Notice>) => onNotice(event.data)
    void read().then((initial) => {
      if (!disposed) { setQueue(initial); setReady(true) }
    }).catch(() => { if (!disposed) setError('无法读取批次记录，请恢复浏览器存储后刷新。') })
    return () => { mounted.current = false; disposed = true; bus?.close(); channel.current = null }
  }, [])

  const autoResume = useEffectEvent(() => {
    if (document.visibilityState === 'visible') requestWork()
  })
  useEffect(() => {
    if (!ready || !enabled) return
    const resume = () => autoResume()
    resume()
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => { window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume) }
  }, [ready, enabled, seedanceKey, domesticKey, overseasKey, policy.legacyProvider])
  useEffect(() => () => { tracking.current?.abort(); wake.current?.() }, [])

  const authorizedIds = authorizedQueueIds(queue, liveGrants)
  // The same local row can be retried from a different window. Never show a
  // previous attempt's image or save-only controls for a replacement receipt.
  const rescueImages: Record<string, string> = {}
  for (const batch of queue.batches) for (const item of batch.items) {
    const local = rescues[item.id]
    if (local && item.task?.taskId === local.taskId && item.task.provider === local.provider &&
      (item.status === 'running' || item.status === 'attention' || item.failure === 'remote')) {
      rescueImages[item.id] = local.image
    }
  }
  return { lastCreated, batches: queue.batches, shoots:queue.shoots, authorizedIds, paused: queue.paused, submissionPaused: Boolean(queue.submissionPaused), ready, busy, enqueueing, error, progress, rescueImages, drive, setSubmissionPaused, checkFolder, repairFolder }
}
