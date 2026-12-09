import type { CostumeItem } from '@/types/gallery'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { legacyFanPack, LEGACY_FAN_PACK, type FanPackInfo } from '@/lib/fanPackIndex'

export const FAN_COSTUME_LABEL = 'T8粉丝套装'
export const FAN_COSTUME_CLAIM = 'B站：T8star-Aix，充电动态领取'
export const FAN_COSTUME_CATEGORY = '比基尼泳装'
export const FAN_COSTUME_KEY = 'pose_atlas_fan_costumes_v1'
export const MAX_FAN_ZIP = 32 * 1024 * 1024
const maxImage = 3 * 1024 * 1024
const maxTotal = 64 * 1024 * 1024
const maxCount = 300
const idPattern = /^T8-OUTFIT-R2-[0-9]{3,5}$/
const filePattern = /^(?:img|thumbs)\/T8-OUTFIT-R2-[0-9]{3,5}\.webp$/
const shaPattern = /^[a-f0-9]{64}$/

type Row = Pick<CostumeItem, 'id' | '服装名称' | '标签' | '关键词'>
export type FanCostume = CostumeItem & { source: 'fan'; fanDigest: string }
export type FanStoredItem = FanCostume & { bytes: number }
export type FanPackage = { info: FanPackInfo; items: FanStoredItem[]; originals: Map<string, Blob>; bytes: number }
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/.test(value)

async function image(bytes: Uint8Array<ArrayBuffer>, sha: string, thumbnail: boolean) {
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2,'0')).join('')
  const blob = new Blob([bytes], { type: 'image/webp' })
  if (digest !== sha || await rasterImageMime(blob) !== 'image/webp') throw new Error('image integrity')
  const bitmap = await createImageBitmap(blob)
  try {
    if (bitmap.width < 1 || bitmap.height < 1 || Math.max(bitmap.width, bitmap.height) > (thumbnail ? 1024 : 3000)) {
      throw new Error('image dimensions')
    }
    return blob
  } finally { bitmap.close() }
}

export async function decodeFanPackage(archive: Blob): Promise<FanPackage> {
  if (archive.size < 22 || archive.size > MAX_FAN_ZIP) throw new Error('archive size')
  const { unzipSync } = await import('fflate')
  let rejected = false
  let total = 0
  const names = new Set<string>()
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()), { filter: entry => {
    const { name, originalSize } = entry
    if (names.has(name) || names.size >= maxCount * 2 + 1 ||
        !Number.isSafeInteger(originalSize) || originalSize <= 0 ||
        (name === 'manifest.json' ? originalSize > 768 * 1024 : !filePattern.test(name) || originalSize > maxImage) ||
        (total += originalSize) > maxTotal) {
      rejected = true
      return false
    }
    names.add(name)
    return true
  } })
  if (rejected || !files['manifest.json']) throw new Error('invalid archive entries')
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files['manifest.json']))
  if (manifest?.format !== 't8-fan-costumes/1' || manifest.collection !== 'T8-fan-outfits' ||
      !Array.isArray(manifest.items) || !manifest.items.length || manifest.items.length > maxCount ||
      names.size !== 1 + 2 * manifest.items.length) throw new Error('unsupported manifest')
  const ids = new Set<string>()
  const result: FanStoredItem[] = []
  const originals = new Map<string, Blob>()
  let bytes = 0
  for (const row of manifest.items) {
    const { id, name, tags, prompt, imageSHA256, thumbSHA256 } = row ?? {}
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id) || !text(name, 160) ||
        !Array.isArray(tags) || tags.length > 24 || !tags.every((x: unknown) => text(x, 60)) || !text(prompt, 1200) ||
        typeof imageSHA256 !== 'string' || !shaPattern.test(imageSHA256) ||
        typeof thumbSHA256 !== 'string' || !shaPattern.test(thumbSHA256)) throw new Error('invalid costume')
    ids.add(id)
    const full = files['img/' + id + '.webp']
    const thumb = files['thumbs/' + id + '.webp']
    if (!full || !thumb) throw new Error('missing images')
    const details: Row = { id, 服装名称: name, 标签: tags, 关键词: prompt }
    const [original, thumbnail] = await Promise.all([
      image(new Uint8Array(full), imageSHA256, false),
      image(new Uint8Array(thumb), thumbSHA256, true),
    ])
    const knownProfile = legacyFanPack(id)
    const currentCategory = text(row.category, 60) ? row.category : text(manifest.category, 60) ? manifest.category
      : knownProfile.id === LEGACY_FAN_PACK ? '粉丝服装' : knownProfile.category
    const thumbnailUrl = await blobToDataUrl(thumbnail)
    const size = original.size + thumbnailUrl.length
    bytes += size
    originals.set(id, original)
    result.push({ ...details, source: 'fan', fanDigest: [imageSHA256,thumbSHA256,JSON.stringify(details)].join(':'), bytes: size,
      分类: currentCategory, 一级分类: '现实', 敏感: true, 来源: FAN_COSTUME_LABEL,
      缩略图: thumbnailUrl, 预览图: '', 原图: '', 检索: [id, name, FAN_COSTUME_LABEL, currentCategory, ...tags].join(' ') })
  }
  const legacy = legacyFanPack(result[0].id)
  const known = legacy.id !== LEGACY_FAN_PACK && result.every((row) => legacyFanPack(row.id).id === legacy.id)
  const seed = new TextEncoder().encode([...ids].sort().join('\n'))
  const packId = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', seed)), x => x.toString(16).padStart(2, '0')).join('')
  const category = text(manifest.category, 60) ? manifest.category : known ? legacy.category : '粉丝服装'
  const info = { id: known ? legacy.id : packId, category,
    title: known ? legacy.title : text(manifest.title, 100) ? manifest.title : '粉丝服装套装' }
  return { info, items: result, originals, bytes }
}
