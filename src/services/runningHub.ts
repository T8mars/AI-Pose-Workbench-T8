import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { GenerationResultUnavailable, runningHubSubmitDiagnostic, type RunningHubSubmitDiagnostic } from '@/lib/generationFailure'
import { referenceImageUrl } from '@/lib/recipeImages'
import {
  isRunningHubOutput, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME,
  RH_INFO, RH_QUERY, RH_RUN, RH_UPLOAD, RH_UPLOAD_BYTES, type RunningHubProvider,
} from '@/lib/runningHubEndpoints'
import type { RecipeState } from '@/types/gallery'
import type { GenerationProgress } from './aiGenerator'
import { independentReferences } from '@/lib/requestReferences'

export interface RunningHubTaskHandle {
  provider: RunningHubProvider
  baseUrl: typeof RUNNINGHUB_APPS[RunningHubProvider]['origin']
  taskId: string
  model: string
  submittedAt: number
}

export class RunningHubRejectedError extends Error {
  readonly diagnostic?: RunningHubSubmitDiagnostic
  constructor(message: string, diagnostic?: RunningHubSubmitDiagnostic) { super(message); this.diagnostic = diagnostic }
}
export class RunningHubTerminalError extends Error {}

type NodeInfo = {
  nodeId: string
  fieldName: string
  fieldType: string
  description?: string
  nodeName?: string
  required?: boolean
}
type NodeValue = Pick<NodeInfo, 'nodeId' | 'fieldName'> & { fieldValue: string }
type Json = Record<string, unknown>
type Progress = (p: GenerationProgress) => void

const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const string = (value: unknown): string => typeof value === 'string' ? value : ''
const prefix = (provider: RunningHubProvider) => '[' + RUNNINGHUB_APPS[provider].name + '] '
const signalFor = (signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(60000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function rhRequest(provider: RunningHubProvider, path: string, apiKey: string, init: RequestInit) {
  if (!apiKey.trim()) throw new Error(prefix(provider) + '请先配置该地区的 API Key。')
  const headers = new Headers(init.headers)
  headers.set('Authorization', 'Bearer ' + apiKey.trim())
  headers.set('x-target-url', RUNNINGHUB_APPS[provider].origin + path)
  return fetch('/api/proxy', { ...init, headers, cache: 'no-store', redirect: 'error', signal: signalFor(init.signal || undefined) })
}

async function responseData(res: Response): Promise<Json> {
  return object(await res.json().catch(() => undefined))
}

function message(status: number, payload: Json, key: string) {
  const reported = string(payload.errorMessage) || string(payload.msg) || string(payload.message) || string(object(payload.error).message)
  const safe = key ? reported.split(key).join('***') : reported
  return safe ? safe.slice(0, 280) : 'HTTP ' + status
}

function nodesFrom(raw: unknown): NodeInfo[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((row) => {
    const node = object(row)
    const nodeId = typeof node.nodeId === 'number' && Number.isSafeInteger(node.nodeId) ? String(node.nodeId) : string(node.nodeId)
    const fieldName = string(node.fieldName)
    const fieldType = string(node.fieldType).toUpperCase()
    if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(nodeId) || !/^[a-zA-Z0-9_.:-]{1,96}$/.test(fieldName) || !fieldType) return []
    return [{ nodeId, fieldName, fieldType, description: string(node.description), nodeName: string(node.nodeName), required: node.required === true }]
  })
}

export function runningHubInputFields(raw: unknown, count: number) {
  const nodes = nodesFrom(raw)
  const images = nodes.filter((node) => node.fieldType === 'IMAGE')
  const strings = nodes.filter((node) => node.fieldType === 'STRING' || node.fieldType === 'TEXT')
  const positive = strings.filter((node) => !/negative|负面|反向/i.test([node.fieldName, node.nodeName, node.description].join(' ')))
  const exact = positive.filter((node) => /^prompt$/i.test(node.fieldName))
  const described = positive.filter((node) => /prompt|指令|提示词|编辑描述/i.test([node.fieldName, node.description].join(' ')))
  const prompt = exact.length === 1 ? exact[0] : described.length === 1 ? described[0] : positive.length === 1 ? positive[0] : undefined
  if (!prompt || !images.length) throw new Error('应用未返回可识别的编辑提示词和图片输入；未上传文件或提交。')
  if (count < 1) throw new Error('请选择或上传至少 1 张参考图。')
  if (count > images.length) throw new Error('该应用最多接收 ' + images.length + ' 张参考图，请减少参考图后再试。')
  if (images.slice(count).some((node) => node.required)) throw new Error('该应用还有必填图片输入，请补齐参考图。')
  return { prompt, images: images.slice(0, count) }
}

async function upload(provider: RunningHubProvider, key: string, source: string, signal?: AbortSignal) {
  const read = await fetch(referenceImageUrl(source), { credentials: 'omit', signal: signalFor(signal) })
  if (!read.ok) throw new Error(prefix(provider) + '读取参考图失败（HTTP ' + read.status + '）。')
  const blob = await read.blob()
  if (!blob.size || blob.size > RH_UPLOAD_BYTES) throw new Error(prefix(provider) + '单张参考图须大于 0，且不超过 10 MiB。')
  const mime = await rasterImageMime(blob)
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : undefined
  if (!extension || !mime) throw new Error(prefix(provider) + '参考图须为有效的 PNG、JPEG 或 WebP。')
  const form = new FormData()
  form.append('file', blob.slice(0, blob.size, mime), 'reference.' + extension)
  const res = await rhRequest(provider, RH_UPLOAD, key, { method: 'POST', body: form, signal })
  const data = await responseData(res)
  const fileName = string(object(data.data).fileName) || string(data.fileName)
  if (!res.ok || (data.code !== undefined && data.code !== 0) || !fileName) {
    throw new Error(prefix(provider) + '上传参考图失败：' + message(res.status, data, key))
  }
  return fileName
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const stop = () => { clearTimeout(timer); reject(signal?.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve() }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

function imageURL(raw: unknown): URL | undefined {
  try {
    const result = object(raw)
    const url = new URL(string(result.url))
    if (url.protocol === 'https:' && !url.username && !url.password &&
        (/^(png|jpe?g|webp|image\/(?:png|jpeg|webp))$/i.test(string(result.outputType)) || /\.(png|jpe?g|webp)$/i.test(url.pathname))) return url
  } catch { /* ignore non-images */ }
}

async function download(url: URL, signal?: AbortSignal) {
  const downloadSignal = signalFor(signal)
  let res: Response | undefined
  try { res = await fetch(url.href, { credentials: 'omit', redirect: 'error', signal: downloadSignal }) } catch { /* attempt known CORS fallback */ }
  if (!res?.ok && isRunningHubOutput(url)) {
    signal?.throwIfAborted()
    res = await fetch('/api/proxy', { headers: { 'x-target-url': url.href }, credentials: 'omit', redirect: 'error', signal: signalFor(signal) })
  }
  if (!res?.ok) throw new Error('结果下载失败；任务编号已保留，可继续查询。')
  const blob = await res.blob()
  const mime = await rasterImageMime(blob)
  if (!mime) throw new Error('RunningHub 返回的结果不是有效图片；任务编号已保留。')
  return blobToDataUrl(blob.slice(0, blob.size, mime))
}

export async function resumeRunningHubTask(params: { task: RunningHubTaskHandle; apiKey: string; signal?: AbortSignal; onProgress?: Progress; pollMs?: number }) {
  const { task, apiKey, signal, onProgress } = params
  const { provider } = task
  if (task.baseUrl !== RUNNINGHUB_APPS[provider].origin || !isRunningHubTaskId(task.taskId)) throw new Error(prefix(provider) + '任务地区或编号不匹配。')
  const deadline = Date.now() + 12 * 60_000
  do {
    signal?.throwIfAborted()
    const res = await rhRequest(provider, RH_QUERY, apiKey, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: task.taskId }), signal })
    const data = await responseData(res)
    if (!res.ok) throw new Error(prefix(provider) + '查询失败：' + message(res.status, data, apiKey))
    const status = string(data.status).toUpperCase()
    if (status === 'SUCCESS') {
      const outputs = Array.isArray(data.results) ? data.results : []
      const url = outputs.map(imageURL).find(Boolean)
      try {
        if (!url) throw new GenerationResultUnavailable()
        try {
          return { imageUrl: await download(url, signal), sourceImageUrl: url.href, modelUsed: task.model, providerUsed: provider }
        } catch (error) {
          signal?.throwIfAborted()
          throw new GenerationResultUnavailable('原任务已完成，但暂时无法取回图片。', { cause: error })
        }
      } catch {
        signal?.throwIfAborted()
        throw new GenerationResultUnavailable('原任务未能下载有效图片。请按原编号重新查询结果，不要重发。')
      }
    }
    if (['FAILED', 'FAILURE', 'CANCELLED', 'CANCELED'].includes(status)) {
      throw new RunningHubTerminalError(prefix(provider) + '生成失败：' + message(res.status, data, apiKey))
    }
    if (!['QUEUED', 'PENDING', 'RUNNING', 'PROCESSING', 'WAITING', 'SUBMITTED', 'CREATED', 'IN_PROGRESS'].includes(status)) {
      throw new Error(prefix(provider) + '暂未确认任务状态：' + message(res.status, data, apiKey))
    }
    const running = ['RUNNING', 'PROCESSING', 'IN_PROGRESS'].includes(status)
    onProgress?.({ stage: running ? 'running' : 'queue', message: prefix(provider) + (running ? '正在生成' : '任务排队中') })
    await wait(params.pollMs ?? 3000, signal)
  } while (Date.now() < deadline)
  throw new Error(prefix(provider) + '查询超时；已保留任务编号，请继续查询。')
}

export interface PreparedRunningHubGeneration {
  provider: RunningHubProvider
  payload: { webappId: string; nodeInfoList: NodeValue[] }
}

async function readAppInputs(provider: RunningHubProvider, key: string, signal?: AbortSignal): Promise<unknown> {
  let result: Response
  try { result = await rhRequest(provider, RH_INFO + '?webappId=' + RUNNINGHUB_APPS[provider].appId, key, { method: 'GET', signal }) }
  catch {
    signal?.throwIfAborted()
    throw new RunningHubAppReadError(prefix(provider) + '无法读取应用输入。请检查网络、代理和对应地区的应用状态。')
  }
  const info = await responseData(result)
  if (result.status === 401 || result.status === 403) throw new RunningHubAuthError(prefix(provider) + '访问被拒绝。请核对该地区的 API Key 和应用权限。')
  if (!result.ok || info.code !== 0) throw new RunningHubAppReadError(prefix(provider) + '无法读取应用输入。请检查网络、代理和对应地区的应用状态。')
  return object(info.data).nodeInfoList
}

export class RunningHubAppReadError extends RunningHubRejectedError {}
class RunningHubAuthError extends RunningHubAppReadError {}

export async function checkRunningHubConfiguration(provider: RunningHubProvider, apiKey: string, signal?: AbortSignal) {
  if (!apiKey.trim()) return { status: 'missing-key' } as const
  let raw: unknown
  try { raw = await readAppInputs(provider, apiKey, signal) }
  catch (error) {
    return { status: error instanceof RunningHubAuthError ? 'denied' : 'unavailable' } as const
  }
  const max = nodesFrom(raw).filter((node) => node.fieldType === 'IMAGE').length
  try { runningHubInputFields(raw, max) }
  catch { return { status: 'incompatible' } as const }
  return { status: 'ready', max } as const
}

export async function prepareRunningHubGeneration(params: {
  provider: RunningHubProvider; apiKey: string; recipe: RecipeState; prompt: string; signal?: AbortSignal; onProgress?: Progress
}): Promise<PreparedRunningHubGeneration> {
  const { provider, recipe, signal, onProgress } = params
  const app = RUNNINGHUB_APPS[provider]
  const key = params.apiKey.trim()
  const prompt = params.prompt.trim()
  const refs = independentReferences(recipe)
  if (!prompt || !refs.length) throw new RunningHubRejectedError(prefix(provider) + '请提供编辑提示词和至少一张参考图。')

  onProgress?.({ stage: 'check', message: prefix(provider) + '正在读取应用输入' })
  const fields = runningHubInputFields(await readAppInputs(provider, key, signal), refs.length)
  const payload: NodeValue[] = [{ nodeId: fields.prompt.nodeId, fieldName: fields.prompt.fieldName, fieldValue: prompt }]
  onProgress?.({ stage: 'upload', message: prefix(provider) + '正在上传参考图' })
  for (const [i, node] of fields.images.entries()) {
    payload.push({ nodeId: node.nodeId, fieldName: node.fieldName, fieldValue: await upload(provider, key, refs[i].source, signal) })
  }
  return { provider, payload: { webappId: app.appId, nodeInfoList: payload } }
}

export async function submitRunningHubGeneration(prepared: PreparedRunningHubGeneration, key: string, signal?: AbortSignal): Promise<RunningHubTaskHandle> {
  const { provider, payload } = prepared
  signal?.throwIfAborted()
  let res: Response
  try {
    res = await rhRequest(provider, RH_RUN, key, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify(payload),
    })
  } catch {
    signal?.throwIfAborted()
    throw new Error(prefix(provider) + '提交结果未知；请先去对应地区核对任务记录，勿直接重复提交。')
  }
  const data = await responseData(res)
  const diagnostic = runningHubSubmitDiagnostic(res.status, data.code)
  const taskId = object(data.data).taskId
  // Provider codes for queued/running are not rejections. Without a receipt, reconcile rather than retry.
  const acceptedState = diagnostic.code === 804 || diagnostic.code === 813
  if (!acceptedState && ((res.ok && diagnostic.code !== undefined && diagnostic.code !== 0) || [400, 401, 403, 422].includes(res.status))) {
    throw new RunningHubRejectedError(prefix(provider) + '提交被拒绝：' + message(res.status, data, key), diagnostic)
  }
  if (!res.ok || (diagnostic.code !== 0 && !acceptedState) || !isRunningHubTaskId(taskId)) {
    throw new Error(prefix(provider) + '未收到可靠的任务编号；提交结果未知，请先核对任务记录。')
  }
  return { provider, baseUrl: RUNNINGHUB_APPS[provider].origin, taskId, model: RUNNINGHUB_MODEL_NAME, submittedAt: Date.now() }
}

export async function generateWithRunningHub(params: {
  provider: RunningHubProvider; apiKey: string; recipe: RecipeState; prompt: string; signal?: AbortSignal
  onProgress?: Progress; onSubmitting?: () => Promise<void>; onSubmitted?: (task: RunningHubTaskHandle) => Promise<void>; pollMs?: number
}) {
  const prepared = await prepareRunningHubGeneration(params)
  await params.onSubmitting?.()
  const task = await submitRunningHubGeneration(prepared, params.apiKey.trim(), params.signal)
  await params.onSubmitted?.(task)
  return resumeRunningHubTask({ ...params, task })
}
