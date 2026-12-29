import { settingIssue } from '@/lib/characterCatalog'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { GenerationResultUnavailable, ReferenceUploadAccessError, RunningHubReferenceLayoutError, runningHubSubmitDiagnostic, type RunningHubSubmitDiagnostic } from '@/lib/generationFailure'
import { referenceImageUrl } from '@/lib/recipeImages'
import {
  isRunningHubOutput, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME, RUNNINGHUB_ANGLE_MODEL_NAME, RUNNINGHUB_MASK_MODEL_NAME, RH_ANGLE_SLOTS, RH_ANGLE_PROMPT, hasCompleteRunningHubAngleBindings,
  RH_INFO, RH_QUERY, RH_RUN, RH_UPLOAD, RH_UPLOAD_BYTES, type RunningHubProvider,
} from '@/lib/runningHubEndpoints'
import type { RecipeState } from '@/types/gallery'
import type { GenerationProgress } from './aiGenerator'
import { independentReferences } from '@/lib/requestReferences'
import { numberedReferencePromptForRequest } from '@/lib/referenceRoles'

export interface RunningHubTaskHandle {
  provider: RunningHubProvider
  baseUrl: typeof RUNNINGHUB_APPS[RunningHubProvider]['origin']
  taskId: string
  model: string
  submittedAt: number
  /** Valid receipt paired with an error. Only an explicit lookup can settle it. */
  needsReview?: true
}

export class RunningHubRejectedError extends Error {
  readonly diagnostic?: RunningHubSubmitDiagnostic
  constructor(message: string, diagnostic?: RunningHubSubmitDiagnostic) { super(message); this.diagnostic = diagnostic }
}
export class RunningHubTerminalError extends Error {}

/** Deliberately not a rejection: resubmitting might incur a second charge. */
export class RunningHubReceiptConflict extends Error {
  readonly task: RunningHubTaskHandle
  constructor(task: RunningHubTaskHandle) {
    super('需核对：平台同时返回了错误和任务编号。请只查询原任务，不要重复提交。')
    this.task = { ...task, needsReview: true }
  }
}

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
  if (Array.isArray(raw) && raw.filter(row => string(object(row).fieldType).toUpperCase() === 'IMAGE').length !== images.length)
    throw new RunningHubReferenceLayoutError('有图片槽位无法识别；未上传文件或提交。')
  if (new Set(images.map(node => node.nodeId + ':' + node.fieldName)).size !== images.length) {
    throw new RunningHubReferenceLayoutError('应用声明了重复的图片输入；未上传文件或提交。')
  }
  const declared = images.map(node => {
    const field = /^(?:images\.)?image[_-]?([1-9][0-9]?)$/i.exec(node.fieldName)
    const caption = /^(?:图(?:片)?|参考图|Image)\s*([1-9][0-9]?)(?![0-9])/i.exec((node.nodeName ?? '').trim())
    if (field && caption && field[1] !== caption[1])
      throw new RunningHubReferenceLayoutError('应用声明的参考图序号不完整或冲突；未上传文件或提交。')
    return Number(field?.[1] || caption?.[1] || 0)
  })
  if (declared.some(Boolean)) {
    if ([...declared].sort((a,b) => a-b).some((number,index) => number !== index + 1)) {
      throw new RunningHubReferenceLayoutError('应用声明的参考图序号不完整或冲突；未上传文件或提交。')
    }
    const ordinals = new Map(images.map((node,index) => [node,declared[index]]))
    images.sort((a,b) => ordinals.get(a)! - ordinals.get(b)!)
  }
  const strings = nodes.filter((node) => node.fieldType === 'STRING' || node.fieldType === 'TEXT')
  const positive = strings.filter((node) => !/negative|负面|反向/i.test([node.fieldName, node.nodeName, node.description].join(' ')))
  const exact = positive.filter((node) => /^prompt$/i.test(node.fieldName))
  const described = positive.filter((node) => /prompt|指令|提示词|编辑描述/i.test([node.fieldName, node.description].join(' ')))
  const prompt = exact.length === 1 ? exact[0] : described.length === 1 ? described[0] : positive.length === 1 ? positive[0] : undefined
  if (!prompt || !images.length) throw new Error('应用未返回可识别的编辑提示词和图片输入；未上传文件或提交。')
  if (nodes.some(n => n !== prompt && n.nodeId === prompt.nodeId && n.fieldName === prompt.fieldName))
    throw new RunningHubReferenceLayoutError('应用的提示词输入冲突；未上传文件或提交。')
  if (!Number.isInteger(count) || count < 1) throw new Error('请选择或上传至少 1 张参考图。')
  if (count > images.length) throw new Error('该应用最多接收 ' + images.length + ' 张参考图，请减少参考图后再试。')
  if (images.slice(count).some((node) => node.required)) throw new Error('该应用还有必填图片输入，请补齐参考图。')
  return { prompt, images: images.slice(0, count) }
}

async function upload(provider: RunningHubProvider, key: string, source: string, signal?: AbortSignal) {
  const read = await fetch(referenceImageUrl(source), { credentials: 'omit', signal: signalFor(signal) })
  if (!read.ok) throw new Error(prefix(provider) + '读取参考图失败（HTTP ' + read.status + '）。')
  return uploadBlob(provider, key, await read.blob(), signal)
}

async function uploadBlob(provider: RunningHubProvider, key: string, blob: Blob, signal?: AbortSignal) {
  return uploadPreparedBlob(provider, key, blob, await runningHubImageFormat(provider, blob), signal)
}

async function runningHubImageFormat(provider: RunningHubProvider, blob: Blob) {
  if (!blob.size || blob.size > RH_UPLOAD_BYTES) throw new Error(prefix(provider) + '单张参考图须大于 0，且不超过 10 MiB。')
  const mime = await rasterImageMime(blob)
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : undefined
  if (!extension || !mime) throw new Error(prefix(provider) + '参考图须为有效的 PNG、JPEG 或 WebP。')
  return { mime, extension }
}

async function uploadPreparedBlob(provider: RunningHubProvider, key: string, blob: Blob, {mime, extension}: Awaited<ReturnType<typeof runningHubImageFormat>>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const form = new FormData()
  form.append('file', blob.slice(0, blob.size, mime), 'reference.' + extension)
  const res = await rhRequest(provider, RH_UPLOAD, key, { method: 'POST', body: form, signal })
  const data = await responseData(res)
  const fileName = string(object(data.data).fileName) || string(data.fileName)
  if (!res.ok || (data.code !== undefined && data.code !== 0) || !fileName) {
    const detail = prefix(provider) + '上传参考图失败：' + message(res.status, data, key)
    if (res.status === 401 || res.status === 403) throw new ReferenceUploadAccessError(res.status, detail)
    throw new Error(detail)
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
      const url = outputs.map(imageURL).find(url => url && (task.model !== RUNNINGHUB_MASK_MODEL_NAME || isRunningHubOutput(url)))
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

async function readAppInputs(provider: RunningHubProvider, key: string, signal?: AbortSignal, appId: string = RUNNINGHUB_APPS[provider].appId): Promise<unknown> {
  let result: Response
  try { result = await rhRequest(provider, RH_INFO + '?webappId=' + appId, key, { method: 'GET', signal }) }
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
  const problem = settingIssue(recipe, provider)
  if (problem) throw new RunningHubRejectedError(problem)
  const refs = independentReferences(recipe)
  if (['portrait','costume','pose'].some(role=>recipe[role as 'portrait'|'costume'|'pose'] && !refs.some(ref=>ref.kind===role)) ||
      recipe.extraImages?.some(ref=>!ref.url)) throw new RunningHubRejectedError(prefix(provider) + '参考图缺少图片；请重新选择或移除。')
  const prompt = numberedReferencePromptForRequest(recipe, params.prompt, refs)
  if (!prompt.trim() || !refs.length) throw new RunningHubRejectedError(prefix(provider) + '请提供编辑提示词和至少一张参考图。')

  onProgress?.({ stage: 'check', message: prefix(provider) + '正在读取应用输入' })
  const fields = runningHubInputFields(await readAppInputs(provider, key, signal), refs.length)
  const payload: NodeValue[] = [{ nodeId: fields.prompt.nodeId, fieldName: fields.prompt.fieldName, fieldValue: prompt }]
  onProgress?.({ stage: 'upload', message: prefix(provider) + '正在上传参考图' })
  for (const [i, node] of fields.images.entries()) {
    payload.push({ nodeId: node.nodeId, fieldName: node.fieldName, fieldValue: await upload(provider, key, refs[i].source, signal) })
  }
  return { provider, payload: { webappId: app.appId, nodeInfoList: payload } }
}

export type RunningHubAngleEditImages = Record<keyof typeof RH_ANGLE_SLOTS, Blob>

function angleInputIssue(raw: unknown) {
  const nodes = nodesFrom(raw)
  const declared = new Map(nodes.map(n => [n.nodeId + ':' + n.fieldName, n]))
  const prompt = RH_ANGLE_PROMPT
  const slots = Object.values(RH_ANGLE_SLOTS)
  const wrong = slots.findIndex(id => declared.get(id + ':image')?.fieldType !== 'IMAGE')
  if (wrong !== -1) return { slot: wrong + 1 }
  if (!Array.isArray(raw) || raw.length !== slots.length + 1 || declared.size !== raw.length ||
      declared.get(prompt.nodeId + ':' + prompt.fieldName)?.fieldType !== prompt.fieldType) return { slot: 0 }
}

export type ReferenceCheck =
  | { kind: 'ready'; max: number }
  | { kind: 'missing-key' | 'denied' | 'unavailable' }
  | { kind: 'layout' | 'missing' | 'excess'; row: number; slot: number }

/** Explicit read-only check. No file, prompt or reference name ever leaves the client.
 * Generation rechecks the same contract on each real request, never reuses this result. */
export async function checkReferenceSlots(provider: RunningHubProvider, apiKey: string, counts: readonly number[],
  angle: boolean, signal?: AbortSignal): Promise<ReferenceCheck> {
  if (!apiKey.trim()) return { kind: 'missing-key' }
  if (!counts.length || counts.some(n => !Number.isSafeInteger(n) || n < 1))
    return { kind: 'missing', row: Math.max(0, counts.findIndex(n => !Number.isSafeInteger(n) || n < 1)), slot: 1 }
  let raw: unknown
  try {
    raw = await readAppInputs(provider, apiKey, signal, angle ? RUNNINGHUB_APPS[provider].angleAppId : RUNNINGHUB_APPS[provider].appId)
  } catch (error) {
    signal?.throwIfAborted()
    return { kind: error instanceof RunningHubAuthError ? 'denied' : 'unavailable' }
  }
  if (angle) {
    const problem = angleInputIssue(raw)
    if (problem) return { kind: 'layout', row: 0, slot: problem.slot }
    const row = counts.findIndex(n => n !== 5)
    if (row >= 0) return { kind: counts[row] > 5 ? 'excess' : 'missing', row, slot: Math.min(6, counts[row] + 1) }
    return { kind: 'ready', max: 5 }
  }
  const nodes = nodesFrom(raw).filter(n => n.fieldType === 'IMAGE')
  const max = nodes.length
  let fields
  try { fields = runningHubInputFields(raw, max) }
  catch {
    const repeated = nodes.findIndex((n, i) => nodes.some((v, j) => j < i && v.nodeId === n.nodeId && v.fieldName === n.fieldName))
    return { kind: 'layout', row: 0, slot: repeated + 1 }
  }
  for (const [row, count] of counts.entries()) {
    if (count > max) return { kind: 'excess', row, slot: max + 1 }
    const missing = fields.images.findIndex((n, i) => i >= count && n.required)
    if (missing !== -1) return { kind: 'missing', row, slot: missing + 1 }
  }
  return { kind: 'ready', max }
}

/** Dedicated, opt-in image edit. Files selected for ordinary synthesis are not
 * interchangeable with these named roles, and no missing slot is repeated. */
export async function prepareRunningHubAngleEdit(params: {
  provider: RunningHubProvider; apiKey: string; images: RunningHubAngleEditImages; prompt: string;
  signal?: AbortSignal; onProgress?: Progress; beforeUpload?: () => Promise<void>
}): Promise<PreparedRunningHubGeneration> {
  const { provider, images, prompt, signal, onProgress } = params
  const key = params.apiKey.trim()
  const appId = RUNNINGHUB_APPS[provider].angleAppId
  const fail = (detail: string) => new RunningHubRejectedError(prefix(provider) + detail + '；未上传或提交。')
  const slots = Object.entries(RH_ANGLE_SLOTS) as [keyof RunningHubAngleEditImages, string][]
  if (!key) throw fail('请配置所选地区的 API Key')
  if (!images || !prompt.trim()) throw fail('请提供五个图片槽位和编辑提示词')
  const missing = slots.filter(([role])=>!Object.hasOwn(images,role) || !(images[role] instanceof Blob))
  if (missing.length) throw fail('请显式提供图片槽位 ' + missing.map(([role])=>role).join('、'))
  if (Object.keys(images).some(k => !Object.hasOwn(RH_ANGLE_SLOTS, k))) throw fail('图片槽位不受此应用支持')
  onProgress?.({ stage: 'check', message: prefix(provider) + '正在读取多角编辑应用输入' })
  const raw = await readAppInputs(provider, key, signal, appId)
  if (angleInputIssue(raw)) throw fail('多角编辑 AI 应用的输入结构与已核验配置不一致')
  // Both verified apps declare nonempty opaque defaults. Do not use those
  // defaults, including if metadata omits "required"; preflight all five local files.
  const files = []
  for (const [role,nodeId] of slots) {
    const source = images[role]
    if (role === 'mask' && await rasterImageMime(source) !== 'image/png') throw fail('遮罩须为 PNG 图片')
    files.push({nodeId, source, format: await runningHubImageFormat(provider, source)})
  }
  const payload: NodeValue[] = []
  const uploaded = new Map<Blob,string>()
  onProgress?.({ stage: 'upload', message: prefix(provider) + '正在上传已选多角编辑图片' })
  for (const {nodeId,source,format} of files) {
    signal?.throwIfAborted()
    let fieldValue = uploaded.get(source)
    if (!fieldValue) {
      await params.beforeUpload?.()
      fieldValue = await uploadPreparedBlob(provider, key, source, format, signal)
      uploaded.set(source, fieldValue)
    }
    payload.push({nodeId, fieldName:'image', fieldValue})
  }
  payload.push({nodeId:RH_ANGLE_PROMPT.nodeId, fieldName:RH_ANGLE_PROMPT.fieldName, fieldValue:prompt})
  return {provider,payload:{webappId:appId,nodeInfoList:payload}}
}

async function submitAndRecord(prepared: PreparedRunningHubGeneration, params: {
  apiKey: string; signal?: AbortSignal; onSubmitted?: (task: RunningHubTaskHandle) => Promise<void>
}, model?: string) {
  let receipt: RunningHubTaskHandle
  try {
    receipt = await submitRunningHubGeneration(prepared, params.apiKey.trim(), params.signal)
  } catch (error) {
    if (!(error instanceof RunningHubReceiptConflict)) throw error
    const conflict = model ? new RunningHubReceiptConflict({ ...error.task, model }) : error
    await params.onSubmitted?.(conflict.task)
    throw conflict
  }
  const task = model ? { ...receipt, model } : receipt
  await params.onSubmitted?.(task)
  return task
}

export async function generateRunningHubAngleEdit(params: Parameters<typeof prepareRunningHubAngleEdit>[0] & {
  onSubmitting?: () => Promise<void>; onSubmitted?: (task: RunningHubTaskHandle) => Promise<void>; pollMs?: number
}) {
  const prepared = await prepareRunningHubAngleEdit(params)
  await params.onSubmitting?.()
  const task = await submitAndRecord(prepared, params)
  return resumeRunningHubTask({ ...params, task })
}

export async function generateRunningHubMaskedEdit(params: {
  provider: RunningHubProvider; apiKey: string; base: Blob; mask: Blob; guide?: Blob; prompt: string; signal?: AbortSignal;
  onProgress?: Progress; beforeUpload?: () => Promise<void>; onSubmitting?: () => Promise<void>;
  onSubmitted?: (task: RunningHubTaskHandle) => Promise<void>; pollMs?: number
}) {
  const { base, mask, guide } = params
  if (!params.prompt.trim() || base === mask || guide === base || guide === mask) throw new RunningHubRejectedError('缺少修图指令或独立蒙版；未上传或提交。')
  const prompt = [
    guide
      ? 'Edit image 1 only. Images 2 and 4 repeat the original canvas. Image 3 is an optional local placement and shape guide. Follow its placement inside the mask, not its colors, lines, lighting or appearance; do not copy it or add a second subject.'
      : 'Edit image 1 only. Images 2–4 are deliberate copies of the original canvas, not different subjects or views.',
    'Image 5 is the edit mask. White is editable, black is protected. Do not redraw anything outside it. Match the input dimensions and composition. Output one image.',
    params.prompt.trim(),
  ].join('\n')
  const prepared = await prepareRunningHubAngleEdit({ ...params, prompt, images: { base, front: base, left: guide ?? base, right: base, mask } })
  await params.onSubmitting?.()
  const task = await submitAndRecord(prepared, params, RUNNINGHUB_MASK_MODEL_NAME)
  return resumeRunningHubTask({ ...params, task })
}

export async function submitRunningHubGeneration(prepared: PreparedRunningHubGeneration, key: string, signal?: AbortSignal): Promise<RunningHubTaskHandle> {
  const { provider, payload } = prepared
  const app = RUNNINGHUB_APPS[provider]
  if (payload.webappId !== app.appId && payload.webappId !== app.angleAppId) throw new RunningHubRejectedError(prefix(provider) + '应用与所选地区不匹配；未提交。')
  if (payload.webappId === app.angleAppId && !hasCompleteRunningHubAngleBindings(payload.nodeInfoList)) {
    throw new RunningHubRejectedError(prefix(provider) + '请显式填写五个图片槽位和编辑提示词；未提交。')
  }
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
  const nested = object(data.data).taskId
  const top = data.taskId
  const taskId = nested ?? top
  const acceptedState = diagnostic.code === 804 || diagnostic.code === 813
  const unknown = () => new Error(prefix(provider) + '未收到可靠的任务编号；提交结果未知，请先核对任务记录。')
  // Never round a 19-digit JSON number, choose between disagreeing IDs or retry an ambiguous receipt.
  if (nested != null && top != null && nested !== top) throw unknown()
  if (isRunningHubTaskId(taskId)) {
    const task = { provider, baseUrl: app.origin, taskId,
      model: payload.webappId === app.angleAppId ? RUNNINGHUB_ANGLE_MODEL_NAME : RUNNINGHUB_MODEL_NAME, submittedAt: Date.now() }
    if (!res.ok || (diagnostic.code !== 0 && !acceptedState) || nested == null) throw new RunningHubReceiptConflict(task)
    return task
  }
  if (taskId != null && taskId !== '') throw unknown()
  if (!acceptedState && ((res.ok && diagnostic.code !== undefined && diagnostic.code !== 0) || [400, 401, 403, 422].includes(res.status))) {
    throw new RunningHubRejectedError(prefix(provider) + '提交被拒绝：' + message(res.status, data, key), diagnostic)
  }
  throw unknown()
}

export async function generateWithRunningHub(params: {
  provider: RunningHubProvider; apiKey: string; recipe: RecipeState; prompt: string; signal?: AbortSignal
  onProgress?: Progress; onSubmitting?: () => Promise<void>; onSubmitted?: (task: RunningHubTaskHandle) => Promise<void>; pollMs?: number
}) {
  const prepared = await prepareRunningHubGeneration(params)
  await params.onSubmitting?.()
  const task = await submitAndRecord(prepared, params)
  return resumeRunningHubTask({ ...params, task })
}
