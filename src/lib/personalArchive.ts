import { normalizeHair } from './hairDesign'
import { STYLE_CARD_NOTE_LIMIT } from './stylePresets'
import { assetIsPrivate,isMarked,recipeIsPrivate,type PrivacyMarks } from './manualPrivacy'
import { frozenMetadata, readFrozen, type FrozenKind } from '@/lib/frozenPose'
import { rasterImageMime, blobToDataUrl } from '@/lib/imageFiles'
import { customReference, type ReferenceItems, type ReferenceKind } from '@/lib/recipeImages'
import { DRAFT_NAME_LIMIT, normalizeDraftName, sameDraftName, type NamedDraft } from '@/lib/namedDrafts'
import type { DraftOptions } from '@/lib/studioDraft'
import { selectCostumeView } from '@/lib/costumeSources'
import type { CostumeItem, PoseItem, RecipeState } from '@/types/gallery'

export const PERSONAL_FORMAT = 't8-personal-archive/1'
export const PERSONAL_KINDS = ['portrait', 'costume', 'pose'] as const
export const PERSONAL_KEYS = {
  portrait: 'pose_atlas_custom_faces_v1', costume: 'pose_atlas_custom_costumes_v1',
  pose: 'pose_atlas_custom_poses_v1', drafts: 'pose_atlas_named_drafts_v1',
} as const
export const PERSONAL_STORAGE_KEYS = [PERSONAL_KEYS.portrait, PERSONAL_KEYS.costume, PERSONAL_KEYS.pose, PERSONAL_KEYS.drafts]
export const PERSONAL_CHANGED = 't8-personal-storage-changed'
const MAX_ARCHIVE = 120 * 1024 ** 2
const MAX_IMAGE = 20 * 1024 ** 2
const MAX_DRAFT = 20 * 1024 ** 2
const MAX_DRAFT_TOTAL = 64 * 1024 ** 2
const MAX_MANIFEST = 2 * 1024 ** 2
const MAX_ASSETS = 500
const MAX_DRAFTS = 12
const idPattern = /^[A-Za-z0-9_.-]{1,150}$/
const digestPattern = /^[a-f0-9]{64}$/
const rasterData = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,([a-zA-Z0-9+/=]+)$/
const privateText = /(?:https?:\/\/|data:|blob:|file:[\\/]|[A-Za-z]:[\\/]|[\\]{2}\S+|api[_ -]?key\s*[:=]|authorization\s*[:=]|\bbearer\s+\S+|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)\S{10,})/i

type Reference = ReferenceItems[ReferenceKind]
type Asset = { kind: ReferenceKind; id: string; name: string; sha256: string; frozen?: {kind:FrozenKind; angle?:string} }
type Ref = { type: 'personal' | 'catalog'; id: string; depth?: boolean; view?: string }
type Draft = { id: string; name: string; timestamp: number; prompt: string | null; options: DraftOptions; refs: Record<ReferenceKind, Ref | null>; omittedRefs: ReferenceKind[] }
type Manifest = { format: typeof PERSONAL_FORMAT; assets: Asset[]; drafts: Draft[]; omissions: number }
export type PersonalData = { [K in ReferenceKind]: ReferenceItems[K][] } & { drafts: NamedDraft[] }
export type PersonalSelection = { [K in ReferenceKind | 'drafts']: ReadonlySet<string> }
export type PersonalCatalog = { [K in ReferenceKind]: ReferenceItems[K][] }
export type PersonalArchive = { manifest: Manifest; items: ReadonlyMap<string, Reference> }

function cleanId(value: unknown): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('Invalid item identity')
  return value
}

function cleanLabel(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100 || /[\x00-\x1f]/.test(value) || privateText.test(value)) throw new Error('Invalid item label')
  return value
}
function safeText(value: unknown, length: number) {
  return typeof value === 'string' && value.length <= length && !privateText.test(value) && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ? value : undefined
}
function assetKey(kind: ReferenceKind, id: string) { return kind + ':' + id }
function referenceName(kind: ReferenceKind, item: Reference) {
  if (kind === 'pose') return (item as ReferenceItems['pose']).姿势名称
  if (kind === 'costume') return (item as CostumeItem).服装名称
  return (item as ReferenceItems['portrait']).标题
}
function simpleFields(x: unknown, keys: string[]): Record<string, string | number | boolean> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
  const obj = x as Record<string, unknown>
  return Object.fromEntries(keys.flatMap<[string, string | number | boolean]>(key => {
    const v = obj[key]
    if (typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) return [[key, v]]
    const str = safeText(v, 8_000)
    return str === undefined ? [] : [[key, str]]
  }))
}
const providers = ['seedance','runninghub-cn','runninghub-global','gemini','gpt','qwen','doubao','comfyui','pixai'] as const
const flags = {
  gpt: ['endpointMode','size','quality','inputFidelity','background','outputFormat','moderation'],
  gemini: ['endpointMode','aspectRatio','imageSize'],
  pixai: ['aspectRatio','size','mode','negativePrompt','seed'],
  qwen: ['size','promptExtend','watermark','negativePrompt','n'],
  doubao: ['size','sequentialImageGeneration','watermark','responseFormat'],
  comfyui: ['workflowId','inputMode','promptNodeId','portraitNodeId','costumeNodeId','poseNodeId','stitchedNodeId','randomizeSeed','timeoutSec'],
}
const seedanceKeys = ['resolution','ratio','format','quality','width','height','size','background','watermark','seed','negativePrompt','promptExtend','promptExtendMode']
function editorFieldsMatch(provider: string, group: Record<string, string | number | boolean>) {
  const booleans = new Set(['promptExtend', 'watermark', 'randomizeSeed'])
  const numbers = new Set(['timeoutSec', 'n', 'seed'])
  return Object.entries(group).every(([key, value]) => booleans.has(key) ? typeof value === 'boolean'
    : numbers.has(key) ? typeof value === 'number' && Number.isInteger(value) &&
      (key === 'seed' ? value >= -1 : key === 'timeoutSec' ? value >= 1 && value <= 3600 : value >= 1 && value <= 8)
      : typeof value === 'string' && (key === 'negativePrompt' || value.length <= 180)) && Object.hasOwn(flags, provider)
}
function cleanOptions(input: Partial<DraftOptions>): DraftOptions {
  const activeProvider = input.activeProvider
  if (!activeProvider || !providers.includes(activeProvider)) throw new Error('Unsupported provider in draft')
  const original = input.models?.[activeProvider]
  const model = safeText(original?.model,150)
  const customModel = safeText(original?.customModel,150)
  if (model === undefined || !model || customModel === undefined ||
      !/^[A-Za-z0-9_.:/@-]{1,150}$/.test(model) || customModel && !/^[A-Za-z0-9_.:/@-]{1,150}$/.test(customModel)) {
    throw new Error('Invalid model in draft')
  }
  const params = input.parameters as Record<string, unknown> | undefined
  const fields = Object.hasOwn(flags, activeProvider) ? flags[activeProvider as keyof typeof flags] : []
  const group = simpleFields(params?.[activeProvider], fields)
  // A complete set from the known editor schema only; / settings and workflow JSON are not portable.
  // Older personal archives had no mode. Keep their node settings usable.
  if (group.inputMode !== 't2i' && group.inputMode !== 'i2i') delete group.inputMode
  const optionalParameters = ['negativePrompt', 'seed', 'inputMode']
  const parameters = fields.length && fields.filter(key => !optionalParameters.includes(key)).every(key => Object.hasOwn(group, key))
    && editorFieldsMatch(activeProvider, group) ? { [activeProvider]: group } as DraftOptions['parameters'] : undefined
  const seedance = activeProvider === 'seedance' && idPattern.test(model)
    ? { [model]: simpleFields(input.seedance?.[model], seedanceKeys) } : {}
  const hair=normalizeHair(input.hair)
  return { activeProvider, ...(hair && (!hair.style || safeText(hair.style,48)) ? {hair}:{}), stylePreset: safeText(input.stylePreset,120) ?? '', styleCardNote: safeText(input.styleCardNote,STYLE_CARD_NOTE_LIMIT), sendStitchedSheet: input.sendStitchedSheet === true,
    models: { [activeProvider]: { model, customModel } }, seedance, parameters, oneProvider: true }
}

function draftRef(kind: ReferenceKind, ref: Reference | null, selected: ReadonlyMap<string, string>): Ref | null {
  if (!ref) return null
  if (ref.source === 'fan' || ref.source === 'upload' && selected.get(ref.id) !== ref.原图) return null
  const mode = kind === 'pose' ? { depth: ref.source !== 'upload' && Boolean((ref as PoseItem).useDepth) }
    : kind === 'costume' && (ref as CostumeItem).selectedView && idPattern.test((ref as CostumeItem).selectedView!)
      ? { view: (ref as CostumeItem).selectedView } : {}
  return { type: ref.source === 'upload' ? 'personal' : 'catalog', id: cleanId(ref.id), ...mode }
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2,'0')).join('')
}
function bytesOf(data: string) {
  if (typeof data !== 'string' || data.length > Math.ceil(MAX_IMAGE / 3) * 4 + 100) throw new Error('Personal file too large')
  const body = rasterData.exec(data)?.[1]
  if (!body) throw new Error('Only local raster pictures can be included')
  const bytes = Uint8Array.from(atob(body), c => c.charCodeAt(0))
  if (!bytes.length || bytes.length > MAX_IMAGE) throw new Error('Personal file too large')
  return bytes
}

export async function buildPersonalZip(data: PersonalData, selection: PersonalSelection, marks?:PrivacyMarks) {
  const manifest: Manifest = { format: PERSONAL_FORMAT, assets: [], drafts: [], omissions: 0 }
  const files: Record<string, Uint8Array<ArrayBuffer>> = {}
  let total = 0
  for (const kind of PERSONAL_KINDS) {
    for (const item of data[kind]) {
      if (!selection[kind].has(item.id)) continue
      if (assetIsPrivate(item,marks)) { manifest.omissions++;continue }
      if (manifest.assets.length >= MAX_ASSETS) throw new Error('Too many selected items')
      try {
        if (item.source !== 'upload') throw new Error('Not a personal upload')
        const id = cleanId(item.id), name = cleanLabel(referenceName(kind, item)), bytes = bytesOf(item.原图)
        const hash = await sha256(bytes)
        if (!files['media/' + hash]) { files['media/' + hash] = bytes; total += bytes.length }
        const frozen=kind==='pose' ? frozenMetadata(item as PoseItem) : undefined
        manifest.assets.push({ kind, id, name, sha256: hash, ...(frozen && {frozen}) })
      } catch { manifest.omissions++ }
      if (total > MAX_ARCHIVE) throw new Error('Selected images exceed the backup size budget')
    }
  }
  const included = Object.fromEntries(PERSONAL_KINDS.map(kind => {
    const ids = new Set(manifest.assets.filter(asset => asset.kind === kind).map(asset => asset.id))
    return [kind, new Map(data[kind].filter(item => ids.has(item.id)).map(item => [item.id, item.原图]))]
  })) as Record<ReferenceKind, Map<string, string>>
  for (const { id, name, draft, updatedAt } of data.drafts) {
    if (!selection.drafts.has(id)) continue
    if (isMarked(marks,'draft',id) || recipeIsPrivate(draft.recipe,marks)) {manifest.omissions++;continue}
    if (manifest.drafts.length >= MAX_DRAFTS) throw new Error('Too many selected drafts')
    try {
      const omittedRefs: ReferenceKind[] = []
      const refs = Object.fromEntries(PERSONAL_KINDS.map(kind => {
        const original = draft.recipe[kind]
        const ref = draftRef(kind, original, included[kind])
        if (original && !ref) { manifest.omissions++; omittedRefs.push(kind) }
        return [kind, ref]
      })) as Draft['refs']
      const prompt = safeText(draft.prompt, 24_000)
      if (draft.prompt !== null && prompt === undefined) manifest.omissions++
      manifest.omissions += (draft.recipe.extraImages?.length ?? 0) + Object.keys(draft.recipe.workflowImages ?? {}).length
      manifest.drafts.push({ id: cleanId(id), name: cleanLabel(name), timestamp: Number.isSafeInteger(updatedAt) ? updatedAt : 0,
        prompt: prompt ?? null, options: cleanOptions(draft.options), refs, omittedRefs })
    } catch { manifest.omissions++ }
  }
  if (!manifest.assets.length && !manifest.drafts.length) throw new Error('No portable personal items selected')
  const { zipSync } = await import('fflate')
  files['manifest.json'] = new TextEncoder().encode(JSON.stringify(manifest))
  const bytes = new Uint8Array(zipSync(files, { level: 1 }))
  if (bytes.length > MAX_ARCHIVE) throw new Error('Archive too large')
  return { blob: new Blob([bytes], { type: 'application/zip' }), manifest }
}

function readRef(input: unknown): Ref | null {
  if (input === null || input === undefined) return null
  const ref = input as Partial<Ref>
  if (ref.type !== 'catalog' && ref.type !== 'personal') throw new Error('Invalid draft reference')
  return { type: ref.type, id: cleanId(ref.id), ...(ref.depth === true && { depth: true }),
    ...(ref.view && { view: cleanId(ref.view) }) }
}

export async function readPersonalZip(blob: Blob, signal?: AbortSignal): Promise<PersonalArchive> {
  signal?.throwIfAborted()
  if (blob.size < 22 || blob.size > MAX_ARCHIVE) throw new Error('Invalid archive size')
  const { unzipSync } = await import('fflate')
  const seen = new Set<string>()
  let total = 0
  let rejected = false
  const bytes = new Uint8Array(await blob.arrayBuffer())
  signal?.throwIfAborted()
  const files = unzipSync(bytes, { filter(entry) {
    const limit = entry.name === 'manifest.json' ? MAX_MANIFEST : /^media\/[a-f0-9]{64}$/.test(entry.name) ? MAX_IMAGE : 0
    if (!limit || entry.originalSize <= 0 || entry.originalSize > limit ||
        seen.has(entry.name) || seen.size >= MAX_ASSETS + 1 || (total += entry.originalSize) > MAX_ARCHIVE + MAX_MANIFEST) {
      rejected = true
      return false
    }
    seen.add(entry.name)
    return true
  } })
  if (rejected || !files['manifest.json']) throw new Error('Invalid archive structure')
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files['manifest.json'])) as Partial<Manifest>
  if (input?.format !== PERSONAL_FORMAT || !Array.isArray(input.assets) || input.assets.length > MAX_ASSETS ||
      !Array.isArray(input.drafts) || input.drafts.length > MAX_DRAFTS) throw new Error('Unsupported personal archive')
  const manifest: Manifest = { format: PERSONAL_FORMAT, assets: [], drafts: [], omissions:
    Number.isSafeInteger(input.omissions) && input.omissions! >= 0 ? Math.min(5000, input.omissions!) : 0 }
  const normalized = new Map<string, { data: string; width: number; height: number; bytes: number }>()
  const assets = new Map<string, Reference>()
  for (const a of input.assets) {
    signal?.throwIfAborted()
    const kind = a?.kind
    if (!PERSONAL_KINDS.includes(kind) || !digestPattern.test(a.sha256)) throw new Error('Invalid personal asset')
    const id = cleanId(a.id), name = cleanLabel(a.name)
    const key = assetKey(kind, id)
    if (assets.has(key)) throw new Error('Duplicate personal asset')
    if (!normalized.has(a.sha256)) {
      const raw = files['media/' + a.sha256]
      if (!raw) throw new Error('Missing personal image')
      const bytes = new Uint8Array(raw)
      if (await sha256(bytes) !== a.sha256) throw new Error('Personal image checksum mismatch')
      const source = new Blob([bytes])
      const mime = await rasterImageMime(source)
      if (!mime) throw new Error('Invalid personal raster image')
      const confirmed = source.slice(0, source.size, mime)
      const bitmap = await createImageBitmap(confirmed)
      try {
        if (bitmap.width * bitmap.height > 36_000_000) throw new Error('Personal image dimensions exceed allowance')
        normalized.set(a.sha256, { data: await blobToDataUrl(confirmed), width: bitmap.width, height: bitmap.height, bytes: bytes.length })
      } finally { bitmap.close() }
    }
    const item = normalized.get(a.sha256)!
    const frozen=kind==='pose' ? readFrozen(a.frozen) : undefined
    assets.set(key, { ...customReference(kind, name, item.data, item.width, item.height, item.bytes), id, ...(frozen && {pose3dOutput:frozen.kind,角度:frozen.angle||''}) })
    manifest.assets.push({ kind, id, name, sha256: a.sha256, ...(frozen && {frozen}) })
  }
  if (seen.size !== normalized.size + 1) throw new Error('Unreferenced files in personal archive')
  const draftIds = new Set<string>()
  for (const raw of input.drafts) {
    const id = cleanId(raw?.id), name = cleanLabel(raw.name)
    if (draftIds.has(id) || !raw.refs || typeof raw.refs !== 'object' || !raw.options) throw new Error('Invalid draft metadata')
    draftIds.add(id)
    const refs = Object.fromEntries(PERSONAL_KINDS.map(kind => [kind, readRef(raw.refs[kind])])) as Draft['refs']
    const omittedRefs = Array.isArray(raw.omittedRefs) ? PERSONAL_KINDS.filter(kind => raw.omittedRefs.includes(kind) && !refs[kind]) : []
    manifest.drafts.push({ id, name, refs, omittedRefs, timestamp: Number.isSafeInteger(raw.timestamp) ? raw.timestamp : 0,
      prompt: safeText(raw.prompt,24_000) ?? null, options: cleanOptions(raw.options) })
  }
  if (!manifest.assets.length && !manifest.drafts.length) throw new Error('Empty personal archive')
  return { manifest, items: assets }
}

export type PersonalImportPlan = {
  result: PersonalData
  added: number
  drafts: number
  duplicates: number
  conflicts: number
  missingRefs: number
  omitted: number
}

function sameReference(kind: ReferenceKind, current: Reference, incoming: Reference) {
  if (current.原图 !== incoming.原图) return false
  if (kind !== 'pose') return true
  const a = frozenMetadata(current as PoseItem), b = frozenMetadata(incoming as PoseItem)
  return a?.kind === b?.kind && a?.angle === b?.angle
}

export function planPersonalImport(current: PersonalData, archive: PersonalArchive, catalogue: PersonalCatalog, keepEmpty = false): PersonalImportPlan {
  const result = { portrait: [...current.portrait], costume: [...current.costume], pose: [...current.pose], drafts: [...current.drafts] }
  const out = { result, added: 0, drafts: 0, duplicates: 0, conflicts: 0, missingRefs: 0, omitted: archive.manifest.omissions }
  for (const a of archive.manifest.assets) {
    const row = archive.items.get(assetKey(a.kind, a.id))
    if (!row) throw new Error('Missing validated image')
    const table = result[a.kind] as Reference[]
    const same = table.find(item => item.id === a.id)
    if (same) {
      if (sameReference(a.kind, same, row)) out.duplicates++
      else out.conflicts++
      continue
    }
    table.push(row)
    out.added++
  }
  let draftBytes = result.drafts.reduce((sum, d) => sum + d.bytes, 0)
  for (const d of archive.manifest.drafts) {
    const name = normalizeDraftName(d.name)
    if (!name || Array.from(name).length > DRAFT_NAME_LIMIT || result.drafts.length >= MAX_DRAFTS ||
        result.drafts.some(row => row.id === d.id || sameDraftName(row.name, name))) {
      out.conflicts++
      continue
    }
    const recipe: RecipeState = { portrait: null, costume: null, pose: null }
    let missing = d.omittedRefs.length
    for (const kind of PERSONAL_KINDS) {
      const ref = d.refs[kind]
      if (!ref) continue
      if (ref.type === 'personal') {
        const existing = result[kind].find(item => item.id === ref.id)
        const imported = archive.items.get(assetKey(kind, ref.id))
        if (!existing || !imported || !sameReference(kind, existing, imported)) { missing++; continue }
        if (kind === 'pose') recipe.pose = { ...existing as PoseItem, useDepth: false }
        else if (kind === 'costume') recipe.costume = existing as CostumeItem
        else recipe.portrait = existing as ReferenceItems['portrait']
        continue
      }
      const hit = catalogue[kind].find(item => item.id === ref.id && item.source !== 'fan' && item.source !== 'upload')
      if (!hit) { missing++; continue }
      if (kind === 'pose') recipe.pose = { ...hit as PoseItem, useDepth: Boolean(ref.depth) }
      else if (kind === 'costume') {
        const dress = hit as CostumeItem
        if (ref.view && !dress.views?.some(v => v.id === ref.view)) { missing++; continue }
        recipe.costume = selectCostumeView(dress, ref.view)
      } else recipe.portrait = hit as ReferenceItems['portrait']
    }
    out.missingRefs += missing
    if (missing && !keepEmpty) continue
    const draft = { recipe, prompt: d.prompt, options: d.options }
    const bytes = new TextEncoder().encode(JSON.stringify(draft)).length
    if (bytes > MAX_DRAFT || draftBytes + bytes > MAX_DRAFT_TOTAL) { out.conflicts++; continue }
    draftBytes += bytes
    result.drafts.push({ id: d.id, name, revision: 1, updatedAt: d.timestamp, bytes, draft })
    out.drafts++
  }
  return out
}
