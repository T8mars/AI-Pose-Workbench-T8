import { settingIssue } from '@/lib/characterCatalog'
import { GenerationResultUnavailable, ReferenceUploadAccessError } from '@/lib/generationFailure'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { referenceDeliveryIssue, referencePromptForRequest } from '@/lib/referenceRoles'
import { referenceImageUrl } from '@/lib/recipeImages'
import { independentReferences, requestReferencePlan } from '@/lib/requestReferences'
import { isSeedanceMediaOrigin, isSeedanceOrigin, SEEDANCE_BASE_URL, SEEDANCE_IMAGE_PATH, SEEDANCE_UPLOAD_BYTES, SEEDANCE_UPLOAD_PATH, type SeedanceOrigin } from '@/lib/seedanceEndpoints'
import type { ApiConfig, RecipeState } from '@/types/gallery'
import type { GenerationProgress } from './aiGenerator'
import { seedanceModel, seedancePayload } from './seedanceModels'

export interface SeedanceTaskHandle {
  provider: 'seedance'
  taskId: string
  baseUrl: SeedanceOrigin
  model: string
  submittedAt: number
}

export interface PreparedSeedanceGeneration {
  provider: 'seedance'
  baseUrl: SeedanceOrigin
  payload: ReturnType<typeof seedancePayload>
}

export class SeedanceRejectedError extends Error {}
export class SeedanceTerminalError extends Error {}
export class SeedanceUnknownError extends Error {
  constructor() {
    super('[真真 AI] 提交结果未知，可能已创建任务。请先核对任务记录，再决定是否重新提交。')
  }
}

interface SeedanceResponse {
  id?: string
  task_id?: string
  url?: string
  message?: string
  msg?: string
  detail?: string
  error?: { message?: string }
  data?: {
    task_id?: string
    status?: string
    fail_reason?: string
    result_url?: string
    data?: {
      content?: { image_url?: string; image_urls?: string[] }
      error?: { message?: string }
    }
  }
}

export const isSeedanceTaskId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id)

export function seedanceReferences(recipe: RecipeState) {
  return independentReferences(recipe).map(({ label, name, source, kind }) => ({ label: kind === 'extra' ? name || label : label, source }))
}

function requestSignal(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(60000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function seedanceRequest(path: string, apiKey: string, init: RequestInit = {}, origin: SeedanceOrigin = SEEDANCE_BASE_URL) {
  if (!apiKey.trim()) throw new SeedanceRejectedError('[真真 AI] 请配置 API Key')
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${apiKey.trim()}`)
  headers.set('x-target-url', origin + path)
  return fetch('/api/proxy', { ...init, headers, redirect: 'error', cache: 'no-store', signal: requestSignal(init.signal || undefined) })
}

async function seedanceJson(response: Response): Promise<SeedanceResponse> {
  return await response.json().catch(() => ({})) ?? {}
}

function httpError(response: Response, data: SeedanceResponse) {
  const detail = [data.error?.message, data.detail, data.message, data.msg, response.statusText]
    .find((value) => typeof value === 'string' && value.length > 0) || '请求失败'
  return `[真真 AI] HTTP ${response.status}：${detail.slice(0, 1000)}`
}

function isInterrupted(error: unknown) {
  return error instanceof TypeError || (error instanceof DOMException && ['NetworkError', 'TimeoutError'].includes(error.name))
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => { clearTimeout(timer); reject(signal?.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function publicReference(source: string): string | undefined {
  if (!/^https?:\/\//i.test(source)) return
  const url = new URL(source)
  if (url.username || url.password) throw new Error('参考图地址不能包含登录凭据')
  if (url.origin === globalThis.location?.origin || /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/i.test(url.hostname)) return
  return url.href
}

async function readReference(source: string, signal?: AbortSignal) {
  const url = referenceImageUrl(source)
  const read = async (retry = false) => {
    const response = await fetch(url, { signal: requestSignal(signal), ...(retry ? { cache: 'reload' } : {}) })
    if (response.status === 404) throw new Error('找不到参考图原文件，请重新选择或上传图片。')
    if (!response.ok) throw new Error(`读取参考图失败（HTTP ${response.status}）`)
    if (response.headers.get('content-type')?.toLowerCase().includes('text/html')) throw new Error('参考图地址返回了网页。请检查图片文件或重新上传。')
    return await response.blob()
  }
  try {
    return await read()
  } catch (error) {
    signal?.throwIfAborted()
    if (!isInterrupted(error)) throw error
    // An interrupted read is safe to repeat; never replay a generation submission.
    await wait(500, signal)
    try {
      return await read(true)
    } catch (retryError) {
      signal?.throwIfAborted()
      if (!isInterrupted(retryError)) throw retryError
      throw new Error('读取参考图时连接中断。请检查图库页面是否仍在运行，或重新上传这张图片。', { cause: retryError })
    }
  }
}

async function referenceBlob(source: string, maxBytes: number, signal?: AbortSignal) {
  const blob = await readReference(source, signal)
  if (!blob.size || blob.size > maxBytes) throw new Error(`图片须小于等于 ${maxBytes / 1_000_000} MB`)
  const mime = await rasterImageMime(blob)
  if (!mime) throw new Error('未识别到有效的图片数据')
  const typed = blob.type === mime ? blob : blob.slice(0, blob.size, mime)
  if (mime !== 'image/gif' && mime !== 'image/avif') return typed

  const bitmap = await createImageBitmap(typed)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法转换参考图')
    context.drawImage(bitmap, 0, 0)
    const converted = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!converted || converted.size > maxBytes) throw new Error(`转换后的 PNG 须小于等于 ${maxBytes / 1_000_000} MB`)
    return converted
  } finally { bitmap.close() }
}

async function resolveReference(source: string, maxBytes: number, apiKey: string, signal?: AbortSignal) {
  const publicUrl = publicReference(source)
  if (publicUrl) return publicUrl
  const blob = await referenceBlob(source, maxBytes, signal)
  const form = new FormData()
  form.set('file', blob, `reference.${blob.type.split('/')[1]}`)
  let response: Response
  try {
    response = await seedanceRequest(SEEDANCE_UPLOAD_PATH, apiKey, { method: 'POST', body: form, signal })
  } catch (error) {
    signal?.throwIfAborted()
    if (!isInterrupted(error)) throw error
    throw new Error('参考图已读取，但连接上传代理失败。请检查本地服务和网络后重试。', { cause: error })
  }
  const data = await seedanceJson(response)
  if (response.status === 403 && data.error?.message === 'Target origin not allowed') {
    const local = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/i.test(globalThis.location?.hostname ?? '')
    throw new ReferenceUploadAccessError(403, local
      ? '当前本地代理未启用 www.zzai.app。请退出并重开「AI 姿势图库」启动器（开发环境请重启 Vite），然后刷新重试。'
      : '当前部署的上传代理未启用 www.zzai.app。请更新部署后刷新重试。')
  }
  if (!response.ok) {
    const message = `参考图上传失败：${httpError(response, data)}`
    if (response.status === 401 || response.status === 403) throw new ReferenceUploadAccessError(response.status, message)
    throw new Error(message)
  }
  if (!data.url || !/^https?:\/\//i.test(data.url)) throw new Error('上传代理未返回图片地址。请确认页面通过带 /api/proxy 的图库服务打开。')
  return data.url
}

async function downloadResult(url: string, signal?: AbortSignal) {
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('[真真 AI] 结果链接无效')
  const useProxy = isSeedanceMediaOrigin(target.origin)
  const response = await fetch(useProxy ? '/api/proxy' : target.href, {
    headers: useProxy ? { 'x-target-url': target.href } : undefined,
    credentials: 'omit',
    signal: requestSignal(signal),
  })
  if (!response.ok) throw new Error(`[真真 AI] 图片下载失败（HTTP ${response.status}）`)
  const blob = await response.blob()
  const mime = await rasterImageMime(blob)
  if (!mime || !blob.size) throw new Error('[真真 AI] 返回内容不是有效图片')
  return blobToDataUrl(blob.type === mime ? blob : blob.slice(0, blob.size, mime))
}

export async function resumeSeedanceTask({ task, apiKey, signal, onProgress }: {
  task: SeedanceTaskHandle
  apiKey: string
  signal?: AbortSignal
  onProgress?: (progress: GenerationProgress) => void
}) {
  if (!isSeedanceTaskId(task.taskId)) throw new Error('[真真 AI] 任务编号格式无效')
  if (!isSeedanceOrigin(task.baseUrl)) throw new Error('[真真 AI] 原任务地址无法识别')
  if (!apiKey.trim()) throw new Error('[真真 AI] 请配置原任务的 API Key')
  const deadline = Date.now() + 15 * 60 * 1000
  let backoff = 4000
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    const response = await seedanceRequest(`${SEEDANCE_IMAGE_PATH}/${encodeURIComponent(task.taskId)}`, apiKey, { signal }, task.baseUrl).catch(() => null)
    signal?.throwIfAborted()
    if (!response || response.status === 429 || response.status >= 500 ||
        (response.status === 404 && Date.now() - task.submittedAt < 60000)) {
      const retryHeader = response?.headers.get('retry-after')
      const retryTime = retryHeader ? (Number(retryHeader) * 1000 || Date.parse(retryHeader) - Date.now()) : 0
      void response?.body?.cancel().catch(() => {})
      onProgress?.({ stage: 'queue', message: '真真 AI 查询暂时中断，正在重试…' })
      await wait(Math.min(Math.max(backoff, retryTime || 0), deadline - Date.now()), signal)
      backoff = Math.min(backoff * 2, 30000)
      continue
    }
    const data = await seedanceJson(response)
    if (!response.ok) throw new Error(httpError(response, data))
    backoff = 4000
    const record = data.data
    if (record?.status === 'FAILURE') {
      throw new SeedanceTerminalError(`[真真 AI] 任务 ${task.taskId} 失败：${record.fail_reason || record.data?.error?.message || '服务端未返回原因'}`)
    }
    if (record?.status === 'SUCCESS') {
      const content = record.data?.content
      const url = record.result_url || content?.image_url || content?.image_urls?.[0]
      try {
        if (!url) throw new GenerationResultUnavailable()
        onProgress?.({ stage: 'download', message: '真真 AI 正在下载生成结果…' })
        try {
          const imageUrl = await downloadResult(url, signal)
          return { imageUrl, sourceImageUrl: url, modelUsed: task.model, providerUsed: 'seedance' as const }
        } catch (error) {
          signal?.throwIfAborted()
          throw new GenerationResultUnavailable('原任务已完成，但暂时无法取回图片。', { cause: error })
        }
      } catch {
        signal?.throwIfAborted()
        throw new GenerationResultUnavailable('原任务未能下载有效图片。请按原编号重新查询结果，不要重发。')
      }
    }
    const status = record?.status
    if (status !== 'NOT_START' && status !== 'SUBMITTED' && status !== 'QUEUED' && status !== 'IN_PROGRESS') {
      throw new Error(`[真真 AI] 无法确认任务 ${task.taskId} 的状态：${status || '响应缺少任务状态'}`)
    }
    onProgress?.(status === 'IN_PROGRESS'
      ? { stage: 'running', message: '真真 AI 生成中…' }
      : { stage: 'queue', message: '真真 AI 排队中…' })
    await wait(Math.min(backoff, deadline - Date.now()), signal)
  }
  throw new Error(`[真真 AI] 查询超时，任务 ${task.taskId} 已保留，可恢复跟踪`)
}

type SeedanceGenerationParams = {
  recipe: RecipeState
  prompt: string
  config: ApiConfig
  signal?: AbortSignal
  onProgress?: (progress: GenerationProgress) => void
  onSubmitting?: (prepared: PreparedSeedanceGeneration) => Promise<void>
  onSubmitted?: (task: SeedanceTaskHandle) => Promise<void>
  prepareStitchedSheet?: () => Promise<string>
}

export async function prepareSeedanceGeneration(params: SeedanceGenerationParams): Promise<PreparedSeedanceGeneration> {
  const { recipe, config, signal, onProgress } = params
  const { model: id, apiKey } = config.providers.seedance
  if (!apiKey.trim()) throw new SeedanceRejectedError('[真真 AI] 请配置 API Key')
  const model = seedanceModel(id)
  if (!model) throw new SeedanceRejectedError('[真真 AI] 请选择受支持的模型')
  const settings = config.seedanceParams[id]
  const settingError = settingIssue(recipe, 'seedance', config.sendStitchedSheet || !!params.prepareStitchedSheet)
  if (settingError) throw new SeedanceRejectedError(settingError)
  const refs = requestReferencePlan(recipe, Boolean(params.prepareStitchedSheet))
  const imageCount = refs.length
  const issue = referenceDeliveryIssue(config, recipe,params.prompt)
  if (issue) throw new SeedanceRejectedError(issue)
  const prompt = referencePromptForRequest(config, recipe, params.prompt, { refs })
  seedancePayload(model, prompt, Array<string>(imageCount).fill('pending'), settings)
  const sheet = refs.at(-1)?.kind === 'sheet' ? await params.prepareStitchedSheet!() : undefined
  const images: string[] = []
  const maxBytes = model.maxReferenceMb ? model.maxReferenceMb * 1_000_000 : SEEDANCE_UPLOAD_BYTES
  for (const ref of refs) {
    signal?.throwIfAborted()
    const label = ref.kind === 'extra' ? ref.name || ref.label : ref.label
    onProgress?.({ stage: 'upload', message: `真真 AI 正在准备第 ${images.length + 1}/${refs.length} 张参考图（${label}）…` })
    try {
      const source = ref.kind === 'sheet' ? sheet! : ref.source
      images.push(await resolveReference(source, maxBytes, apiKey, signal))
    }
    catch (error) {
      signal?.throwIfAborted()
      if (error instanceof ReferenceUploadAccessError) throw error
      throw new Error(`[真真 AI] ${label}处理失败：${error instanceof Error ? error.message : '无法读取参考图'}`)
    }
  }
  return { provider: 'seedance', baseUrl: SEEDANCE_BASE_URL, payload: seedancePayload(model, prompt, images, settings) }
}

export async function submitSeedanceGeneration(
  prepared: PreparedSeedanceGeneration,
  apiKey: string,
  signal?: AbortSignal,
): Promise<SeedanceTaskHandle> {
  const { payload, baseUrl } = prepared
  signal?.throwIfAborted()
  const submittedAt = Date.now()
  // Sending another POST after an uncertain response could create a second billable job.
  const response = await seedanceRequest(SEEDANCE_IMAGE_PATH, apiKey, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal,
  }, baseUrl).catch(() => { throw new SeedanceUnknownError() })
  const data = await seedanceJson(response)
  const taskId = [response.headers.get('x-task-id'), data.task_id, data.id, data.data?.task_id].find(isSeedanceTaskId)
  if (!taskId && !response.ok && response.status < 500 && response.status !== 408) {
    throw new SeedanceRejectedError(httpError(response, data))
  }
  if (!taskId) throw new SeedanceUnknownError()
  return { provider: 'seedance', taskId, baseUrl, model: payload.model, submittedAt }
}

export async function generateWithSeedance(params: SeedanceGenerationParams) {
  const prepared = await prepareSeedanceGeneration(params)
  const { signal, onProgress } = params
  const { apiKey } = params.config.providers.seedance
  await params.onSubmitting?.(prepared)
  onProgress?.({ stage: 'queue', message: '正在提交真真 AI 生图任务…' })
  const task = await submitSeedanceGeneration(prepared, apiKey, signal)
  try { await params.onSubmitted?.(task) } catch {
    throw new Error(`[真真 AI] 已创建任务 ${task.taskId}，但恢复记录保存失败。可以按任务编号恢复。`)
  }
  await wait(4000, signal)
  return resumeSeedanceTask({ task, apiKey, signal, onProgress })
}
