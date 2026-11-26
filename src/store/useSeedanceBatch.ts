import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { batchHasPending, batchProvider, BATCH_COUNTS, BATCH_STORAGE_KEY, isBatchProvider, nextBatchJob, restoreBatch, seedanceQueue, type BatchItem, type SeedanceBatch, type SeedanceQueue, type StoredSeedanceQueue } from '@/lib/seedanceBatch'
import { snapshotGeneration } from '@/lib/generationSnapshot'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { SEEDANCE_BASE_URL } from '@/lib/seedanceEndpoints'
import { stitchRecipeCanvas, type GenerationProgress } from '@/services/aiGenerator'
import { isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { prepareRunningHubGeneration, resumeRunningHubTask, RunningHubRejectedError, RunningHubTerminalError, submitRunningHubGeneration, type PreparedRunningHubGeneration } from '@/services/runningHub'
import { isSeedanceTaskId, prepareSeedanceGeneration, resumeSeedanceTask, SeedanceRejectedError, SeedanceTerminalError, submitSeedanceGeneration, type PreparedSeedanceGeneration } from '@/services/seedance'
import type { ApiConfig, GenerationHistoryItem, RecipeState } from '@/types/gallery'

type BatchCommand = {
  create?: { count: number; recipe: RecipeState; prompt: string }
  retry?: string
  recover?: { itemId: string; taskId: string }
  discard?: string
  submit?: boolean
  manual?: boolean
}
type Notice = { submit?: string[]; resume?: string[] }
type Preparation = { provider: 'seedance'; job: PreparedSeedanceGeneration } | PreparedRunningHubGeneration

export function useSeedanceBatch(config: ApiConfig, enabled: boolean, saveResult: (result: GenerationHistoryItem) => Promise<void>) {
  const [queue, setQueue] = useState<SeedanceQueue>(() => seedanceQueue())
  const [busy, setBusy] = useState(false)
  const [enqueueing, setEnqueueing] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<Record<string, GenerationProgress>>({})
  const savingDraft = useRef(false)
  const mounted = useRef(false)
  const channel = useRef<BroadcastChannel | null>(null)
  const tracking = useRef<AbortController | null>(null)
  const eligible = useRef(new Set<string>())
  const recoverable = useRef(new Set<string>())
  const revision = useRef(0)
  const wake = useRef<(() => void) | null>(null)
  const providerConfigs = useRef(config.providers)
  useEffect(() => { providerConfigs.current = config.providers }, [config.providers])
  const seedanceKey = config.providers.seedance.apiKey
  const domesticKey = config.providers['runninghub-cn'].apiKey
  const overseasKey = config.providers['runninghub-global'].apiKey

  const read = async () => seedanceQueue(await idbRead<StoredSeedanceQueue>(BATCH_STORAGE_KEY))

  async function update(change: (previous: SeedanceQueue) => SeedanceQueue) {
    const next = seedanceQueue(await idbUpdate<StoredSeedanceQueue>(BATCH_STORAGE_KEY, (stored) => change(seedanceQueue(stored))))
    setQueue(next)
    channel.current?.postMessage({})
    return next
  }

  async function patchItem(id: string, patch: Partial<BatchItem>, expected?: BatchItem['status']) {
    let updated = false
    await update((previous) => ({
      ...previous, batches: previous.batches.map((batch) => {
        if (!batch.items.some((item) => item.id === id)) return batch
        return { ...batch, items: batch.items.map((item) => {
          if (item.id !== id || (expected && item.status !== expected)) return item
          updated = true
          return { ...item, ...patch }
        }) }
      }),
    }))
    return updated
  }

  function requestWork(notice: Notice = {}) {
    for (const id of notice.submit ?? []) eligible.current.add(id)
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
      await navigator.locks.request(BATCH_STORAGE_KEY, { ifAvailable: true }, async (lock) => {
        if (!lock || signal.aborted) { checked = revision.current; return }
        setBusy(true)
        await update((stored) => ({
          ...stored, batches: stored.batches.map((batch) => restoreBatch(batch)!),
        }))
        const active = new Map<string, Promise<void>>()
        const preparations = new Map<string, Promise<Preparation>>()
        const attempted = new Set<string>()

        const prepare = (batch: SeedanceBatch, apiKey: string) => {
          let prepared = preparations.get(batch.id)
          if (!prepared) {
            const { snapshot } = batch
            const { recipe, prompt } = snapshot
            const provider = batchProvider(batch)
            const providers = providerConfigs.current
            const pending: Promise<Preparation> = provider === 'seedance'
              ? prepareSeedanceGeneration({
                recipe, prompt,
                config: { ...config, ...snapshot.settings, providers: {
                  ...providers, seedance: { ...providers.seedance, model: snapshot.models.seedance.model },
                } },
                signal,
                prepareStitchedSheet: snapshot.settings.sendStitchedSheet ? () => stitchRecipeCanvas(recipe) : undefined,
              }).then((job) => ({ provider: 'seedance', job }))
              : prepareRunningHubGeneration({ provider, recipe, prompt, apiKey, signal })
            prepared = pending.catch((failure) => { preparations.delete(batch.id); throw failure })
            preparations.set(batch.id, prepared)
          }
          return prepared
        }

        const execute = async (batch: SeedanceBatch, job: BatchItem) => {
          let remote = job.task
          const provider = batchProvider(batch)
          const apiKey = providerConfigs.current[provider].apiKey.trim()
          if (!apiKey) return
          let claimed = false
          let sending = false
          try {
            if (!remote) {
              const prepared = await prepare(batch, apiKey)
              signal.throwIfAborted()
              claimed = await patchItem(job.id, { status: 'submitting', error: undefined }, 'queued')
              if (!claimed) return
              signal.throwIfAborted()
              sending = true
              remote = prepared.provider === 'seedance'
                ? await submitSeedanceGeneration(prepared.job, apiKey, signal)
                : await submitRunningHubGeneration(prepared, apiKey, signal)
              await patchItem(job.id, { status: 'running', task: remote })
            } else if (job.status === 'attention') {
              if (!(await patchItem(job.id, { status: 'running', error: undefined }, 'attention'))) return
            }
            const onProgress = (value: GenerationProgress) => setProgress((previous) => ({ ...previous, [job.id]: value }))
            const result = remote.provider === 'seedance'
              ? await resumeSeedanceTask({ task: remote, apiKey, signal, onProgress })
              : await resumeRunningHubTask({ task: remote, apiKey, signal, onProgress })
            signal.throwIfAborted()
            await saveResult({ id: job.id, batchId: batch.id, createdAt: Date.now(), imageUrl: result.imageUrl, sourceImageUrl: result.sourceImageUrl, model: result.modelUsed,
              provider: result.providerUsed, prompt: batch.snapshot.prompt, recipeSummary: batch.summary, snapshot: batch.snapshot })
            await patchItem(job.id, { status: 'done', resultId: job.id, error: undefined })
          } catch (failure) {
            const message = failure instanceof Error ? failure.message : '生成失败'
            if (remote) {
              await patchItem(job.id, { task: remote, status: (failure instanceof SeedanceTerminalError || failure instanceof RunningHubTerminalError) ? 'failed' : signal.aborted ? 'running' : 'attention', error: message })
            } else if (sending && !(failure instanceof SeedanceRejectedError || failure instanceof RunningHubRejectedError)) {
              await patchItem(job.id, { status: 'unknown', error: message })
            } else if (signal.aborted) {
              if (claimed) await patchItem(job.id, { status: 'queued' }, 'submitting')
            } else {
              await patchItem(job.id, { status: 'failed', error: message }, claimed ? 'submitting' : 'queued')
            }
          } finally {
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
            const job = nextBatchJob(items, active, attempted, eligible.current, recoverable.current)
            if (job) {
              const batch = disk.batches.find((entry) => entry.items.includes(job))!
              eligible.current.delete(job.id)
              recoverable.current.delete(job.id)
              attempted.add(job.id)
              active.set(job.id, execute(batch, job).catch(() => {
                setError('任务记录保存失败。请刷新核对任务编号，不要重复提交。')
                controller.abort()
              }).finally(() => active.delete(job.id)))
              continue
            }
            if (checked !== revision.current) continue
            if (!active.size) break
            await Promise.race([...active.values(), new Promise<void>((resolve) => { wake.current = resolve })])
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
      tracking.current = null
      setBusy(false)
      if (checked !== revision.current) requestWork()
    }
  }

  async function drive(command: BatchCommand = {}) {
    if (!enabled || !ready) return
    setError('')
    try {
      if (command.create) {
        const provider = config.activeProvider
        if (!isBatchProvider(provider) || savingDraft.current) return
        if (!config.providers[provider].apiKey.trim()) {
          setError(provider === 'seedance' ? '请先配置真真 AI 的 API Key' : '请先配置对应地区的 RunningHub API Key')
          return
        }
        savingDraft.current = true
        setEnqueueing(true)
        try {
          const { count, recipe, prompt } = command.create
          if (!BATCH_COUNTS.some((option) => option === count)) throw new Error('生成数量无效')
          const snapshot = await snapshotGeneration({ ...recipe, workflowImages: {}, workflowImagesIdentity: undefined }, config, prompt)
          const batch: SeedanceBatch = {
            id: crypto.randomUUID(), createdAt: Date.now(), snapshot, paused: false,
            summary: [recipe.portrait?.标题, recipe.costume?.服装名称, recipe.pose?.姿势名称].filter(Boolean).join(' + ') || '自定义合成',
            items: Array.from({ length: count }, () => ({ id: crypto.randomUUID(), status: 'queued' })),
          }
          await update((stored) => {
            const finished = stored.batches.filter((entry) => !batchHasPending(entry)).slice(-19)
            return { ...stored, batches: [...stored.batches.filter((entry) => batchHasPending(entry) || finished.includes(entry)), batch] }
          })
          announce({ submit: batch.items.map((item) => item.id) })
        } finally {
          savingDraft.current = false
          setEnqueueing(false)
        }
        return
      }
      const id = command.retry || command.recover?.itemId || command.discard
      let edited = false
      const next = await update((stored) => ({
        ...stored, paused: command.manual && !command.discard ? false : stored.paused,
        batches: stored.batches.map((batch) => ({
          ...batch, items: batch.items.map((item) => {
            if (item.id !== id) return item
            if (command.discard && (['queued', 'attention', 'unknown'].includes(item.status) || (stored.paused && item.status === 'running'))) {
              return { ...item, status: 'failed', task: undefined, error: '已放弃本地跟踪' }
            }
            if (command.retry && item.status === 'failed' && !item.error?.startsWith('已放弃')) {
              edited = true
              return { ...item, status: 'queued', error: undefined, task: undefined, resultId: undefined }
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
              return { ...item, status: 'running', error: undefined, task }
            }
            return item
          }),
        })),
      }))
      const items = next.batches.flatMap((batch) => batch.items)
      announce({
        submit: command.submit ? items.filter((item) => item.status === 'queued').map((item) => item.id) : command.retry && edited ? [command.retry] : [],
        resume: command.manual && !id ? items.filter((item) => item.status === 'attention').map((item) => item.id) : [],
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法处理批次')
    }
  }

  async function pause() {
    try {
      await update((previous) => ({ ...previous, paused: true }))
      tracking.current?.abort()
      wake.current?.()
    } catch { setError('暂停状态保存失败，任务编号仍可查询。') }
  }

  const onNotice = useEffectEvent((notice: Notice) => {
    void read().then((next) => {
      setQueue(next)
      if (next.paused) { tracking.current?.abort(); wake.current?.() }
      else if ((notice.submit?.length || notice.resume?.length) || next.batches.some((batch) => batch.items.some((item) => item.status === 'running'))) requestWork(notice)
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
  }, [ready, enabled, seedanceKey, domesticKey, overseasKey])
  useEffect(() => () => { tracking.current?.abort(); wake.current?.() }, [])

  return { batches: queue.batches, paused: queue.paused, ready, busy, enqueueing, error, progress, drive, pause }
}
