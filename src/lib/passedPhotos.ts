import { historyImageHandle, HISTORY_KEY, ownedHistoryImage } from './historyMedia'
import { assertVersionScope, type VersionScope } from './deliveryVersions'
import { historyMediaStatus } from './generationPrivacy'
import { outputIsPrivate, PRIVACY_MARKS_KEY, type PrivacyMarks } from './manualPrivacy'
import { rasterImageMime } from './imageFiles'
import { idbReadMany } from './idbStorage'
import { readReviews, reviewKey, SURVEY_KEY, type Reviews } from './photoSurvey'
import type { GenerationHistoryItem } from '@/types/gallery'
import { BATCH_STORAGE_KEY, seedanceQueue, type SeedanceBatch, type StoredSeedanceQueue } from './seedanceBatch'
import { belongsToShot, joinedHistory, shareableLink, shootLinks, receiptExpected } from './shootLinks'
import type { ShootLedger } from './shootProgress'

export type PassedFile = { key: string; stem: string; planId?: string; size: number; read: (stillOpen?:()=>boolean) => Promise<Blob> }
const limit = 256 * 1024 * 1024
const overhead = 512 // two headers, descriptor and central directory per short ASCII name

export function exposureName(round: number, copy: number) {
  if (!Number.isInteger(round) || round < 1 || round > 800 || !Number.isInteger(copy) || copy < 1 || copy > 8)
    throw Error('Invalid exposure')
  return 'R' + String(round).padStart(3, '0') + '-' + String(copy).padStart(2, '0')
}

// Each volume is independently usable. Do not send, trim or auto-download the rest.
export function passedVolumes(files: readonly PassedFile[], cap = limit) {
  const volumes: PassedFile[][] = []
  let size = 0
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size + overhead > cap)
      throw Error('Invalid image size')
    if (!volumes.length || size + file.size + overhead > cap) { volumes.push([]); size = 0 }
    volumes.at(-1)!.push(file)
    size += file.size + overhead
  }
  return volumes
}

/** Only owned in-memory originals or local raster data. Network and unowned blob: URLs are not opened. */
export function localImage(url: string) {
  const blob = ownedHistoryImage(url)
  if (blob && blob.size > 0 && blob.size <= limit - overhead) return { size: blob.size, read: async () => blob }
  if (!/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(url)) return
  const payload = url.slice(url.indexOf(',') + 1)
  const size = Math.floor(payload.length * 3 / 4) - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0)
  if (size <= 0 || size > limit - overhead || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return
  return { size, read: async () => {
    // Avoid an intermediate JS array for every pixel byte of long data URLs.
    const bytes=new Uint8Array(size)
    let offset=0
    for(let i=0;i<payload.length;i+=65536){
      const block=atob(payload.slice(i,i+65536))
      for(let j=0;j<block.length;j++)bytes[offset++]=block.charCodeAt(j)
    }
    return new Blob([bytes])
  }}
}

// Record identity, not filtered row numbers. Old and multi-batch history with
// no trustworthy round/copy gets a stable opaque local label instead.
export function historyDelivery(items: readonly GenerationHistoryItem[], marks: PrivacyMarks, reviews: Reviews,
  batches: readonly SeedanceBatch[], checked=false, ledger?: ShootLedger) {
  const linked = joinedHistory(items,batches,ledger)
  const common = items[0]?.batchId && items.every(item => item.batchId === items[0].batchId)
    ? batches.find(batch => batch.id === items[0].batchId) : undefined
  const safeCommon = !linked && receiptExpected(common,ledger) ? undefined : common
  const candidates: PassedFile[] = []
  const skipped = { private:0, unavailable:0, invalid:0 }
  const counts = new Map<string,number>()
  const slots = new Map<string,number>()
  for(const item of items)counts.set(item.id,(counts.get(item.id)??0)+1)
  for (const item of items) {
    const key = reviewKey(item)
    if (!checked && !reviews[key]?.pass) continue
    if (!item.id || !Number.isFinite(item.createdAt) || counts.get(item.id)!==1) { skipped.invalid++; continue }
    if (outputIsPrivate(item,marks) || historyMediaStatus(item)==='restricted') { skipped.private++; continue }
    const image = localImage(item.imageUrl)
    if (!image) { skipped.unavailable++; continue }
    const link = linked?.get(item.id)
    if (link && !shareableLink(link,marks)) { skipped.private++; continue }
    const jobs = link ? [link.job] : safeCommon?.items.filter(job => job.id === item.id)
    if (jobs && jobs.length>1) { skipped.invalid++; continue }
    const job=jobs?.[0]
    let stem = 'photo-' + key
    if (job?.exposure) {
      if(job.status!=='done'||job.resultId!==item.id){ skipped.invalid++; continue }
      try { stem = exposureName(job.exposure.round, job.exposure.copy) } catch { skipped.invalid++; continue }
    }
    slots.set(stem,(slots.get(stem)??0)+1)
    candidates.push({ ...image, key, stem, ...(link?{planId:link.batch.director!.shoot!.planId}:{}) })
  }
  const files=candidates.filter(photo=>slots.get(photo.stem)===1)
  skipped.invalid+=candidates.length-files.length
  return {files,skipped}
}

export function historyPassed(items: readonly GenerationHistoryItem[], marks: PrivacyMarks, reviews: Reviews,
  batches: readonly SeedanceBatch[]) {
  return historyDelivery(items,marks,reviews,batches).files
}

// Re-read the original records and marks together, including edits from another window.
export async function verifyHistoryPasses(part: readonly PassedFile[], selected: readonly GenerationHistoryItem[], checked=false,
  versions?:{scope:VersionScope;reviews:Reviews}) {
  const [rows, labels, reviews, stored] = await idbReadMany([HISTORY_KEY, PRIVACY_MARKS_KEY, SURVEY_KEY, BATCH_STORAGE_KEY])
  if (!Array.isArray(rows) || labels !== undefined && (!labels || typeof labels !== 'object' || Array.isArray(labels))) throw Error()
  const saved = readReviews(reviews as Reviews)
  if(versions)assertVersionScope(versions.scope,part,selected,rows,(labels??{}) as PrivacyMarks,versions.reviews,saved,checked)
  const queue=seedanceQueue(stored as StoredSeedanceQueue)
  const plan=part.find(f=>f.planId)?.planId
  const linked=plan?shootLinks(plan,queue.batches,queue.shoots):undefined
  for (const { key,planId,stem } of part) {
    const choices = selected.filter(item => reviewKey(item) === key)
    const previous = choices[0]
    const matches = rows.filter(row => row.id === previous?.id)
    const current = matches[0]
    if(planId){
      const link=linked?.get(previous?.id)
      if(plan!==planId || !previous || !link || !belongsToShot(previous,link) || !shareableLink(link,(labels??{}) as PrivacyMarks) ||
        exposureName(link.round,link.copy)!==stem)throw Error('Series receipt changed')
    }
    if ((!checked && !saved[key]?.pass) || choices.length!==1 || matches.length!==1 ||
        current.createdAt !== previous.createdAt || current.batchId !== previous.batchId ||
        outputIsPrivate(previous,labels as PrivacyMarks) || historyMediaStatus(previous)==='restricted' ||
        current.imageUrl !== historyImageHandle(previous.imageUrl) || outputIsPrivate(current, labels as PrivacyMarks) ||
        historyMediaStatus(current) === 'restricted') throw Error('Photo no longer available')
  }
}

// ZIP_STORED originals; only one decoded file at a time, no JSON, EXIF edits,
// recipes, API tokens or filenames supplied by the user.
export async function passedZip(files: readonly PassedFile[], stillOpen: () => boolean = () => true) {
  if (!files.length || passedVolumes(files).length !== 1) throw Error('Choose a single volume')
  const { Zip, ZipPassThrough } = await import('fflate')
  const parts: Blob[] = []
  const names = new Set<string>()
  let finished = false
  const zip = new Zip((error, bytes, final) => {
    if (error) throw error
    parts.push(new Blob([Uint8Array.from(bytes)]))
    finished = final
  })
  try {
    for (const file of files) {
      if (!stillOpen() || !/^[a-zA-Z0-9-]{1,88}$/.test(file.stem) || names.has(file.stem)) throw Error('Invalid selection')
      names.add(file.stem)
      const blob = await file.read(stillOpen)
      const mime = await rasterImageMime(blob)
      if (!mime || blob.size !== file.size || !stillOpen()) throw Error('Image changed')
      const entry = new ZipPassThrough(file.stem + '.' + (mime === 'image/jpeg' ? 'jpg' : mime.slice(6)))
      zip.add(entry)
      entry.push(new Uint8Array(await blob.arrayBuffer()), true)
    }
    zip.end()
    const result = new Blob(parts, { type: 'application/zip' })
    if (!finished || result.size > limit || !stillOpen()) throw Error('Invalid archive')
    return result
  } finally { zip.terminate() }
}
