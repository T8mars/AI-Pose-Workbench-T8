import { outputIsPrivate,type PrivacyMarks } from './manualPrivacy'
import { rasterImageMime } from './imageFiles'
import type { GenerationHistoryItem } from '@/types/gallery'

export function batchArchiveSelection(results: readonly (GenerationHistoryItem | undefined)[], retainedOnly = false,marks?:PrivacyMarks) {
  return results.flatMap((result, index) => result && !outputIsPrivate(result,marks) && (!retainedOnly || result.retained === true) ? [{ result, position: index + 1 }] : [])
}

export async function buildBatchArchive(entries: ReturnType<typeof batchArchiveSelection>, read: typeof fetch = (input, init) => fetch(input, init),marks?:PrivacyMarks) {
  if (entries.some(({result})=>outputIsPrivate(result,marks))) throw new Error('私密素材不进入通用资料包。')
  if (!entries.length) throw new Error('没有可下载的成片。')
  const { zipSync } = await import('fflate')
  const files: Record<string, Uint8Array> = Object.create(null)
  let total = 0
  for (const { result, position } of entries) {
    const response = await read(result.imageUrl, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error('图片读取失败')
    const blob = await response.blob()
    const mime = await rasterImageMime(blob)
    if (!mime) throw new Error('图片读取失败')
    total += blob.size
    if (total > 256 * 1024 * 1024) throw new Error('ZIP 超过 256 MiB，请分几次下载。')
    const extension = mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length)
    files['zzai-' + String(position).padStart(2, '0') + '.' + extension] = new Uint8Array(await blob.arrayBuffer())
  }
  return zipSync(files, { level: 0 })
}
