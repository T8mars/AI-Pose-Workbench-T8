import type { GenerationHistoryItem } from '@/types/gallery'
import { folderKey, type BatchOutput, type OutputIdentity, type OutputIssue, type OutputProof } from './batchDisk'
import { historyMediaStatus, recipeHasRestrictedReference } from './generationPrivacy'
import { HISTORY_KEY } from './historyMedia'
import { idbReadMany, idbUpdate } from './idbStorage'
import { rasterImageMime } from './imageFiles'
import { localIdentity } from './localIdentity'
import { isMarked, jobIsPrivate, outputIsPrivate, PRIVACY_MARKS_KEY, type PrivacyMarks } from './manualPrivacy'
import { exposureName, type PassedFile } from './passedPhotos'
import { BATCH_STORAGE_KEY, seedanceQueue, type SeedanceBatch, type StoredSeedanceQueue } from './seedanceBatch'

export type FolderSlot = {
  id: string
  position: number
  exposure?: OutputIdentity
  available: boolean
  inHistory: boolean
  retained: boolean
}
export type FolderPhoto = FolderSlot & { proof?: OutputProof; reason?: OutputIssue['reason'] }
export type FolderDecision = Record<string, true>

const uuid = (s: string) => typeof s === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s)
const digest = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const exposureKey = (p: OutputIdentity) => localIdentity([p.id, p.round, p.copy].join(':'))
const photoKey = (p: OutputProof) => exposureKey(p) + ':' + p.sha
export const folderReviewKey = (batch: SeedanceBatch) =>
  't8_folder_pass_v1_' + localIdentity(batch.id + ':' + folderKey(batch).token)
export const hasPassed = (marks: FolderDecision, proof?: OutputProof) => !!proof && marks[photoKey(proof)] === true

/** Start from the persisted queue, never filenames or a history page. Even in
 * unlocked mode, private and restricted originals stay out of the export view. */
export function folderSlots(batch: SeedanceBatch, history: readonly GenerationHistoryItem[], marks: PrivacyMarks): FolderSlot[] {
  if (!uuid(batch.id) || !batch.folder || !uuid(batch.folder.token) || !Array.isArray(batch.items) ||
      batch.items.length > 800 || new Set(batch.items.map(i => i.id)).size !== batch.items.length) throw Error('Unbound batch')
  const sources = new Map<string, GenerationHistoryItem>()
  for (const item of history) {
    if (sources.has(item.id)) throw Error('Ambiguous history')
    sources.set(item.id, item)
  }
  const names = new Set<string>()
  return batch.items.flatMap((job, i) => {
    if (job.status !== 'done' || job.disk === 'excluded') return []
    const recipe = (job.variant?.snapshot ?? batch.snapshot)?.recipe
    const entry = sources.get(job.id)
    if (!recipe || jobIsPrivate(job.id, recipe, marks) || isMarked(marks, 'result', job.id) ||
        recipeHasRestrictedReference(recipe) || (entry && (outputIsPrivate(entry, marks) || historyMediaStatus(entry) === 'restricted'))) return []
    const linked = !!entry && entry.batchId === batch.id
    let exposure: OutputIdentity | undefined
    if (job.exposure) {
      const { round, copy } = job.exposure
      const name = exposureName(round, copy)
      if (names.has(name)) throw Error('Repeated exposure')
      names.add(name)
      exposure = { id: job.id, round, copy }
    }
    const available = !!exposure && uuid(job.id) && job.resultId === job.id && job.disk === 'saved' && (!entry || linked)
    return [{ id: job.id, position: i + 1, exposure, available, inHistory: linked, retained: linked && !!entry?.retained }]
  })
}

export function joinFolderProofs(slots: readonly FolderSlot[], verified: readonly OutputProof[]): FolderPhoto[] {
  const proofs = new Map(verified.map(p => [p.id, p]))
  if (proofs.size !== verified.length) throw Error('Ambiguous proof')
  return slots.map(slot => {
    const p = proofs.get(slot.id)
    if (!slot.available || !p || !slot.exposure || slot.exposure.round !== p.round || slot.exposure.copy !== p.copy ||
        !digest(p.sha) || !Number.isSafeInteger(p.size) || p.size < 9 || p.size > 40 * 1024 * 1024 ||
        !['png','jpg','gif','webp','avif'].includes(p.ext)) return slot
    const proof = { ...slot.exposure, sha: p.sha, size: p.size, ext: p.ext }
    return { ...slot, proof }
  })
}

export function sameFile(a: OutputProof, b?: OutputProof) {
  return !!b && a.id === b.id && a.round === b.round && a.copy === b.copy &&
    a.size === b.size && a.sha === b.sha && a.ext === b.ext
}

export function readFolderMarks(raw: unknown): FolderDecision {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw).filter(([key, value]) =>
    /^\d+-[0-9a-f]+-[0-9a-f]+:[0-9a-f]{64}$/.test(key) && value === true).slice(-800))
}

export function decideFolder(saved: unknown, changes: readonly { proof: OutputProof; pass: boolean }[]) {
  const marks = readFolderMarks(saved)
  for (const { proof, pass } of changes) {
    const key = photoKey(proof)
    if (pass) marks[key] = true
    else delete marks[key]
  }
  return readFolderMarks(marks)
}

// A missing copy can have a pass from an earlier scan. A new pick explicitly
// replaces those marks too, but only for known, eligible siblings. Never infer
// a pass from the exposure alone: a restored file still needs the exact hash.
export function chooseFolderCopy(before: FolderDecision, rows: readonly FolderPhoto[], proof: OutputProof) {
  if (!rows.some(row => row.available && sameFile(proof, row.proof))) throw Error('Unknown copy')
  const scope = new Set(rows.flatMap(row => row.available && row.exposure?.round === proof.round
    ? [exposureKey(row.exposure)] : []))
  const next = readFolderMarks(before)
  for (const key of Object.keys(next)) {
    if (scope.has(key.split(':', 1)[0])) delete next[key]
  }
  return decideFolder(next,[{proof,pass:true}])
}

// One batch is a small set of up to 800 keys. Compare the entire set on
// undo as well, so another window's edit is never overwritten by a stale view.
export async function saveFolderMarks(batch: SeedanceBatch, before: FolderDecision, after: FolderDecision) {
  return idbUpdate<FolderDecision>(folderReviewKey(batch), old => {
    const keys = Object.keys(readFolderMarks(old))
    if (keys.length !== Object.keys(before).length || keys.some(key => !before[key])) throw Error('Review changed')
    return readFolderMarks(after)
  })
}

export async function folderSnapshot(batch: SeedanceBatch) {
  const [saved, history, raw, reviews] = await idbReadMany([BATCH_STORAGE_KEY, HISTORY_KEY, PRIVACY_MARKS_KEY, folderReviewKey(batch)])
  const list = seedanceQueue(saved as StoredSeedanceQueue).batches.filter(b => b.id === batch.id)
  if (list.length !== 1 || list[0].folder?.token !== batch.folder?.token ||
      (history !== undefined && !Array.isArray(history)) || (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))))
    throw Error('Batch or access changed')
  return { slots: folderSlots(list[0], history ?? [], (raw ?? {}) as PrivacyMarks), marks: readFolderMarks(reviews) }
}

export async function scanFolder(batch: SeedanceBatch, slots: readonly FolderSlot[], desktop = window.batchOutput, details = false) {
  const items = slots.flatMap(row => row.available && row.exposure ? [row.exposure] : [])
  if (!items.length) return joinFolderProofs(slots, [])
  const reply = await desktop?.catalog?.({ ...folderKey(batch), items, ...(details ? { details: true } : {}) })
  if (!reply?.verified || reply.error) throw Error('Folder unavailable')
  const rows = joinFolderProofs(slots, reply.verified)
  if (!details || !Array.isArray(reply.unavailable)) return rows
  const issues = new Map(reply.unavailable.map(p => [p.id, p]))
  return rows.map(row => {
    const p = issues.get(row.id)
    if (row.proof || !row.available || !row.exposure || !p || p.round !== row.exposure.round ||
        p.copy !== row.exposure.copy || !['missing','changed','receipt','unverified'].includes(p.reason)) return row
    return { ...row, reason: p.reason }
  })
}

// Serialized reads. A stale page may finish its current thumbnail but cannot
// queue more work. Browser memory holds one page and at most one enlarged image.
let tail: Promise<unknown> = Promise.resolve()
export function readFolderPhoto(batch: SeedanceBatch, proof: OutputProof, preview: boolean,
  live: () => boolean, desktop: BatchOutput | undefined = window.batchOutput) {
  const run = tail.then(async () => {
    if (!live()) throw Error('Closed')
    const reply = await desktop?.picture?.({ ...folderKey(batch), ...proof, preview })
    if (preview && reply?.error === 'FORMAT') throw Error('Preview unavailable')
    if (!live() || reply?.error || reply?.sha !== proof.sha || !(reply.data instanceof Uint8Array) ||
        (preview ? reply.data.length > 1024 * 1024 : reply.data.length !== proof.size)) throw Error('File unavailable')
    const data = Uint8Array.from(reply.data)
    if (!preview) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== proof.sha) throw Error('File changed')
    }
    const type = 'image/' + (preview ? 'png' : proof.ext === 'jpg' ? 'jpeg' : proof.ext)
    const file = new Blob([data], { type })
    if (await rasterImageMime(file) !== type || !live()) throw Error('Format changed')
    return file
  })
  tail = run.catch(() => {})
  return run
}

export function folderPassed(batch: SeedanceBatch, photos: readonly FolderPhoto[], marks: FolderDecision): PassedFile[] {
  return photos.flatMap(({ proof }) => !proof || !hasPassed(marks, proof) ? [] : [{
    key: photoKey(proof), size: proof.size, stem: exposureName(proof.round, proof.copy),
    read: (stillOpen=()=>true) => readFolderPhoto(batch, proof, false, stillOpen),
  }])
}

// Validate the selected volume, rather than an old catalog count or the active page.
export async function verifyFolderPasses(batch: SeedanceBatch, photos: readonly FolderPhoto[], part: readonly PassedFile[]) {
  const expected = new Map(photos.flatMap(row => row.proof ? [[photoKey(row.proof), row.proof] as const] : []))
  const selected = part.map(file => expected.get(file.key))
  const ids = new Set(selected.map(p => p?.id))
  const { slots } = await folderSnapshot(batch)
  const now = await scanFolder(batch, slots.filter(slot => ids.has(slot.id)))
  const after = await folderSnapshot(batch)
  for (const proof of selected) {
    if (!proof || !hasPassed(after.marks, proof) || !sameFile(proof, now.find(row => row.id === proof.id)?.proof) ||
        !after.slots.some(row => row.id === proof.id && row.available && row.exposure?.round === proof.round &&
          row.exposure?.copy === proof.copy)) throw Error('Selection changed')
  }
}
