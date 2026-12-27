import type { ReferenceItems, ReferenceKind } from './recipeImages'
import { assetIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { workImageSize, WORK_IMAGE_MAX } from './workPackRaster'

type Item = ReferenceItems[ReferenceKind]
type Thumbnail = { name: string; src: string; existing: boolean; id: string }
type Sample = { thumbnail: Thumbnail; aspect: number; pixels: Uint8ClampedArray; pose?: { id: string; view: string } }
export type SimilarityReview = {
  checked: number
  skipped: number
  more: boolean
  examples: { incoming: Thumbnail; compared: Thumbnail; views: boolean }[]
}

// A name may explain different views, but is never evidence of identical content.
export function namedView(name: string) {
  const id = /(?:^|[^a-z0-9])(P\d{3,6})(?!\d)/i.exec(name)?.[1].toUpperCase()
  const view = name.match(/正面|俯视|仰视|斜侧|侧面/g)
  return id && view?.length === 1 ? { id, view: view[0] } : undefined
}

// Small, conservative colour/alpha residuals. No face matcher, hashes on disk
// or "duplicate" decisions. Sparse lines need a local error check as well.
export function nearDistance(a: Pick<Sample, 'aspect' | 'pixels'>, b: Pick<Sample, 'aspect' | 'pixels'>) {
  if (!a.pixels.length || a.pixels.length !== b.pixels.length || Math.abs(a.aspect / b.aspect - 1) > .018) return Infinity
  let square = 0, peak = 0
  for (let i = 0; i < a.pixels.length; i++) {
    const difference = Math.abs(a.pixels[i] - b.pixels[i])
    square += difference * difference
    peak = Math.max(peak, difference)
  }
  const mse = square / a.pixels.length
  return mse <= 42 && peak <= 52 ? mse : Infinity
}

async function sample(row: Item, existing: boolean): Promise<Sample> {
  const url = row.原图
  if (url.length > Math.ceil(WORK_IMAGE_MAX / 3) * 4 + 64 ||
      !/^data:image\/(?:png|jpeg|webp);base64,/i.test(url)) throw new Error()
  const raw = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i)
  const blob = new Blob([bytes])
  await workImageSize(blob)
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  try {
    const aspect = bitmap.width / bitmap.height
    const scale = Math.min(1, 144 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const name = '姿势名称' in row ? row.姿势名称 : '服装名称' in row ? row.服装名称 : row.标题
    const thumbnail = { name, src: canvas.toDataURL('image/png'), existing, id: row.id }
    canvas.width = canvas.height = 24
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, 24, 24)
    const pixels = ctx.getImageData(0, 0, 24, 24).data
    return { aspect, pixels, thumbnail, pose: '姿势名称' in row ? namedView(name) : undefined }
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function checkSimilarity(added: Item[], previous: Item[], marks: PrivacyMarks, signal: AbortSignal): Promise<SimilarityReview> {
  const clean = (row: Item) => row.source === 'upload' && !assetIsPrivate(row, marks)
  const prior = previous.filter(clean).slice(0, 60)
  const next = added.filter(clean).slice(0, 50)
  const examples: SimilarityReview['examples'] = []
  const pool: Sample[] = []
  let skipped = 0, more = false
  for (const [rows, existing] of [[prior, true], [next, false]] as const) {
    for (const row of rows) {
      signal.throwIfAborted()
      const item = await sample(row, existing).catch(() => undefined)
      if (!item) { skipped++; continue }
      if (!existing) {
        let best: Sample | undefined, view: Sample | undefined, distance = Infinity
        for (const candidate of pool) {
          if (item.pose && candidate.pose?.id === item.pose.id && candidate.pose.view !== item.pose.view) {
            view ??= candidate
            continue
          }
          const value = nearDistance(item, candidate)
          if (value < distance) { best = candidate; distance = value }
        }
        const match = best ?? view
        if (match && examples.length >= 6) more = true
        else if (match) examples.push({ incoming: item.thumbnail, compared: match.thumbnail, views: !best })
      }
      pool.push(item)
    }
  }
  return { checked: pool.length, skipped, more, examples }
}
