import { ownedHistoryImage } from './historyMedia'
import { PROVIDER_META } from '@/services/aiGenerator'
import { outputIsPrivate,type PrivacyMarks } from './manualPrivacy'
import { historyMediaStatus } from './generationPrivacy'
import { WORK_PACK_MAX_BYTES, readWorkPackZip } from './workPackZip'
import { WORK_IMAGE_MAX, portableWorkRaster } from './workPackRaster'
import { comparisonReferences } from './comparisonReferences'
import { blobToDataUrl } from './imageFiles'
import type { GenerationHistoryItem, ImageProviderId, WorkPackSlot } from '@/types/gallery'

const FORMAT = 't8-local-work'
const manifestName = 'manifest.json'
const outputFile = 'images/output.png'
export const WORK_PACK_REF_LIMIT = 12
export { WORK_PACK_MAX_BYTES }
const slots: readonly WorkPackSlot[] = ['portrait','costume','pose','extra','workflow']
const providers: readonly ImageProviderId[] = ['runninghub-cn','runninghub-global','seedance','comfyui','gemini','gpt','qwen','doubao','pixai'] as const
// Only built-in public model names belong in a package; never copy endpoint IDs,
// custom names or workflow labels. Keep the v1 names readable if the menu changes.
const namedProviders = ['seedance', 'gpt', 'gemini', 'qwen', 'doubao'] as const
const catalogModels = new Set(['local-work-pack', 'gpt-image-1', 'gpt-image-1.5', 'gemini-3-pro-image-preview',
  'qwen-image-global-2.1', ...namedProviders.flatMap(id => PROVIDER_META[id].models.map(model => model.value))
    .filter(value => value !== 'custom' && /^[a-z][a-z0-9_.-]*$/i.test(value))])
const refFile = (i: number) => 'images/ref-' + String(i + 1).padStart(2, '0') + '.png'

type ImageMeta = { file: string; sha256: string; width: number; height: number }
type WorkManifest = {
  format: typeof FORMAT
  version: 1
  provider: ImageProviderId
  model: string
  prompt?: string
  restricted: boolean
  output: ImageMeta
  refs: (ImageMeta & { slot: WorkPackSlot })[]
}

export const workPackSlotLabel: Record<WorkPackSlot, string> = {
  portrait: '人像', costume: '服装', pose: '姿势', extra: '附加参考', workflow: '工作流参考图',
}
export const workPackRestricted = (item: GenerationHistoryItem) => historyMediaStatus(item) === 'restricted'


export function localWorkImage(url: string) {
  if (/^image\/(png|jpeg|webp)$/.test(ownedHistoryImage(url)?.type ?? '')) return true
  return /^data:image\/(?:png|jpe?g|webp);base64,[a-z\d+/=]+$/i.test(url) ||
    (/^\/(?:assets|img|thumbs)\/[a-z\d_%./-]+$/i.test(url) && !/%|\/\.{1,2}(?:\/|$)|\/\//.test(url))
}

export function workPackCandidates(item: GenerationHistoryItem) {
  return comparisonReferences(item).map((ref) => {
    const prefix = ref.id.split(':', 1)[0] as WorkPackSlot
    const slot = slots.includes(prefix) ? prefix : 'extra'
    return { id: ref.id, slot, label: ref.label, url: ref.url, local: localWorkImage(ref.url) }
  })
}

/** Optional user-entered text only. Drop lines that look like a path, endpoint, credential or task receipt. */
export function safeWorkPrompt(raw: string, connectionValues: readonly string[] = []) {
  const source = raw.normalize('NFKC').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '')
  const known = connectionValues.map(s => s.trim().normalize('NFKC')).filter(s => s.length >= 3)
  const blocked = /(?:https?:|ftp:|file:|data:|blob:|www\.|\/\/|[a-z]:[\\/]|[\\/][^\s，。；]+[\\/]|(?:^|\s)\.?[\\/]|(?:api[\s_-]*key|token|secret|bearer|authorization|password|密钥|签名|任务编号|task[\s_-]*id|回执|skill\.md)|\b\d{12,}\b|[a-z0-9_+\-=/]{24,}|@[^\s]+\.[a-z]{2,}|\b(?:localhost|[a-z0-9-]+\.[a-z]{2,}\/(?:[^\s]*)))/i
  // Truncation itself can leave a trailing space/newline. Keep the preview,
  // exported text and the importer's canonical-text check identical.
  return Array.from(source.split('\n').filter(line => !blocked.test(line) && !known.some(value => line.includes(value))).join('\n').trim()).slice(0, 1600).join('').trimEnd()
}

async function sha(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

async function readLocalImage(url: string, signal?: AbortSignal) {
  if (!localWorkImage(url)) throw new Error('资料包只读取本机图片，不访问外部链接。')
  const timeout = AbortSignal.timeout(10_000)
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
  if (!response.ok || Number(response.headers.get('content-length')) > WORK_IMAGE_MAX) throw new Error('无法读取资料包的本机图片。')
  return response.blob()
}

type Raster = typeof portableWorkRaster
type Runtime = { raster?: Raster; read?: typeof readLocalImage }
type ExportOptions = {
  signal?: AbortSignal
  marks?: PrivacyMarks
  selected: readonly string[]
  prompt?: string
  connectionValues?: readonly string[]
  safeMode: boolean
}

function bad(): never { throw new Error('资料包格式不正确，未导入任何内容。') }

export async function exportWorkPack(item: GenerationHistoryItem, options: ExportOptions, runtime: Runtime = {}) {
  options.signal?.throwIfAborted()
  if (outputIsPrivate(item,options.marks)) throw new Error('私密素材不进入通用资料包。')
  const restricted = workPackRestricted(item)
  if (restricted && options.safeMode) throw new Error('安全模式下不能导入或导出标记为敏感的资料包。')
  if (!providers.includes(item.provider)) return bad()
  const all = workPackCandidates(item)
  const chosen = all.filter(row => options.selected.includes(row.id))
  if (chosen.length !== new Set(options.selected).size || chosen.length > WORK_PACK_REF_LIMIT) return bad()
  const manifest: WorkManifest = { format: FORMAT, version: 1, provider: item.provider,
    model: catalogModels.has(item.model) && !options.connectionValues?.some(s => s && item.model.includes(s)) ? item.model : 'local-work-pack',
    restricted, output: {} as ImageMeta, refs: [] }
  const prompt = safeWorkPrompt(options.prompt ?? '', options.connectionValues)
  if (prompt) manifest.prompt = prompt
  const files: Record<string, Uint8Array> = {}
  const raster = runtime.raster ?? portableWorkRaster
  const read = runtime.read ?? readLocalImage
  let total = 0
  async function add(file: string, source: string): Promise<ImageMeta> {
    options.signal?.throwIfAborted()
    if (!localWorkImage(source)) throw new Error('资料包只读取本机图片，不访问外部链接。')
    const image = await raster(await read(source, options.signal))
    options.signal?.throwIfAborted()
    const bytes = new Uint8Array(await image.blob.arrayBuffer())
    total += bytes.length
    if (bytes.length > WORK_IMAGE_MAX || total > WORK_PACK_MAX_BYTES - 32 * 1024) throw new Error('资料包中的文件超过大小限制。')
    files[file] = bytes
    return { file, sha256: await sha(bytes), width: image.width, height: image.height }
  }
  manifest.output = await add(outputFile, item.imageUrl)
  for (const [i, row] of chosen.entries()) manifest.refs.push({ ...await add(refFile(i), row.url), slot: row.slot })
  files[manifestName] = new TextEncoder().encode(JSON.stringify(manifest))
  const { zipSync } = await import('fflate')
  options.signal?.throwIfAborted()
  return zipSync(files, { level: 0 })
}

function exactKeys(value: unknown, required: string[], optional: string[] = []): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key)))
}

function imageMeta(value: unknown, file: string, withSlot = false): ImageMeta {
  if (!exactKeys(value, ['file', 'sha256', 'width', 'height', ...(withSlot ? ['slot'] : [])]) ||
      value.file !== file || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256) ||
      typeof value.width !== 'number' || typeof value.height !== 'number' ||
      ![value.width, value.height].every(edge => Number.isInteger(edge) && edge > 0 && edge <= 8192) ||
      value.width * value.height > 24_000_000) return bad()
  return { file, sha256: value.sha256, width: value.width, height: value.height }
}

export function parseWorkManifest(entries: ReturnType<typeof readWorkPackZip>): WorkManifest {
  let value: unknown
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entries.get(manifestName))) } catch { return bad() }
  if (!exactKeys(value, ['format', 'version', 'provider', 'model', 'restricted', 'output', 'refs'], ['prompt']) ||
      value.format !== FORMAT || value.version !== 1 || !providers.includes(value.provider as ImageProviderId) ||
      typeof value.model !== 'string' || !catalogModels.has(value.model) || typeof value.restricted !== 'boolean' ||
      (value.prompt !== undefined && (typeof value.prompt !== 'string' || safeWorkPrompt(value.prompt) !== value.prompt.replace(/[\u2028\u2029]/g, '\n'))) ||
      !Array.isArray(value.refs) || value.refs.length > WORK_PACK_REF_LIMIT || entries.size !== value.refs.length + 2) return bad()
  const refs = value.refs.map((row, i) => {
    const meta = imageMeta(row, refFile(i), true)
    if (!slots.includes(row.slot as WorkPackSlot) || !entries.has(meta.file)) return bad()
    return { ...meta, slot: row.slot as WorkPackSlot }
  })
  return { format: FORMAT, version: 1, provider: value.provider as ImageProviderId, model: value.model, restricted: value.restricted,
    output: imageMeta(value.output, outputFile), prompt: value.prompt as string | undefined, refs }
}

export async function inspectWorkPack(bytes: Uint8Array, safeMode: boolean, raster: Raster = portableWorkRaster, encode = blobToDataUrl, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const files = readWorkPackZip(bytes)
  const manifest = parseWorkManifest(files)
  if (manifest.restricted && safeMode) throw new Error('安全模式下不能导入或导出标记为敏感的资料包。')
  async function image(meta: ImageMeta) {
    signal?.throwIfAborted()
    const binary = files.get(meta.file)
    if (!binary || await sha(binary) !== meta.sha256) throw new Error('资料包图片校验失败，未导入任何内容。')
    const normalized = await raster(new Blob([Uint8Array.from(binary)], { type: 'image/png' }), true)
    signal?.throwIfAborted()
    if (normalized.width !== meta.width || normalized.height !== meta.height) return bad()
    return encode(normalized.blob)
  }
  const imageUrl = await image(manifest.output)
  const refs = []
  for (const ref of manifest.refs) refs.push({ slot: ref.slot, imageUrl: await image(ref) })
  const id = 'work-pack:' + await sha(new TextEncoder().encode(JSON.stringify(manifest)))
  signal?.throwIfAborted()
  return { id, provider: manifest.provider, model: manifest.model, prompt: manifest.prompt ?? '', imageUrl, importedWork: { restricted: manifest.restricted, refs } }
}
