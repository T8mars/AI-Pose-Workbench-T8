import type { GenerationHistoryItem, RecipeState } from '@/types/gallery'
import { blobToDataUrl, rasterImageMime } from './imageFiles'
import { forgetPreview } from './previewCache'
import { idbRead, idbUpdate } from './idbStorage'

export const HISTORY_KEY = 'pose_atlas_history_v3'
// Files are native IDB Blob handles, not base64 strings, paths or session URLs.
// Keeping the handles on the row lets IndexedDB commit / GC them atomically with
// retain, import, eviction and multi-tab writes, without a second reference count.
type Stored = GenerationHistoryItem & { mediaV1?: Record<string, Blob> }
type Media = { id: string; blob: Blob; url: string }
const pool = new Map<string, Media>()
const byUrl = new Map<string, Media>()
const tag = 't8-image:'
const imageFields = new Set(['imageUrl','sourceImageUrl','原图','缩略图','预览图','url'])
const large = (s: string) => s.length >= 32 * 1024 && /^data:image\/(?:png|jpeg|webp|gif|avif);base64,/.test(s)
const allowed = /^image\/(?:png|jpeg|webp|gif|avif)$/

// Walk only explicit raster fields. Never rewrite user text, workflow JSON,
// opaque provider payloads, mask instructions, or a string in a prompt.
function transform<T>(object: T, replace: (s: string) => string): T {
  function visit(value: unknown): unknown {
    if (!value || typeof value !== 'object' || value instanceof Blob) return value
    if (Array.isArray(value)) return value.map(visit)
    const row = { ...value } as Record<string,unknown>
    for (const [key, child] of Object.entries(row)) {
      if (typeof child === 'string') {
        if (imageFields.has(key)) row[key] = replace(child)
      } else if (key !== 'mediaV1' && !key.startsWith('submitted') && key !== 'settings' && key !== 'models') {
        row[key] = visit(child)
      }
    }
    return row
  }
  return visit(object) as T
}
// Compare the persisted media handle without remounting or revoking the UI pool.
export function historyImageHandle(url: string) { return byUrl.get(url)?.id ?? url }
export function ownedHistoryImage(url: string) { return byUrl.get(url)?.blob }
export function historyImageType(url: string) {
  return ownedHistoryImage(url)?.type || /^data:(image\/\w+);/i.exec(url)?.[1]?.toLowerCase()
}
export function historyImageUsage() {
  let bytes = 0
  for (const { blob } of pool.values()) bytes += blob.size
  return { bytes, count: pool.size }
}

async function unpackRaster(url: string) {
  const comma = url.indexOf(',')
  const mime = url.slice(5, comma - 7)
  const payload = url.slice(comma + 1)
  if (payload.length % 4 || !/^[\w+/]+={0,2}$/.test(payload)) return
  let bytes: Uint8Array<ArrayBuffer>
  try {
    // Decode in aligned blocks: a second full-size binary string causes a
    // transient heap spike on large legacy records.
    const length = payload.length / 4 * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0)
    bytes = new Uint8Array(length)
    for (let offset=0; offset<payload.length; offset+=65536) {
      const block = atob(payload.slice(offset, offset + 65536))
      const base = offset / 4 * 3
      for(let i=0; i<block.length; ++i) bytes[base+i] = block.charCodeAt(i)
    }
  } catch { return }
  const blob = new Blob([bytes], { type:mime })
  if (await rasterImageMime(blob) !== mime) return
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const id = tag + Array.from(hash, x=>x.toString(16).padStart(2,'0')).join('')
  return { id, blob:pool.get(id)?.blob ?? blob }
}

export async function storeHistoryImage(row: Stored, shared = new Map<string,Blob>()): Promise<Stored> {
  if (row.mediaV1) return row
  const data = new Set<string>()
  transform(row,s=>{ if (large(s) || byUrl.has(s)) data.add(s);return s })
  if (!data.size) return row
  const replacements = new Map<string,string>()
  const files:Record<string,Blob> = {}
  for (const url of data) {
    // Avoid persisting a session URL even if the output is recycled as a reference.
    // If a browser lacks digest support, retain the original self-contained string.
    const packed = byUrl.get(url) ?? await unpackRaster(url).catch(()=>undefined)
    if (!packed) continue // unknown legacy media must round-trip untouched
    const {id,blob}=packed
    if (!shared.has(id)) shared.set(id,blob)
    files[id] = shared.get(id)!
    replacements.set(url,id)
  }
  return replacements.size ? {...transform(row,s=>replacements.get(s) ?? s),mediaV1:files} : row
}

// Only publish the new URL set after the database transaction committed.
// Reuse stable handles while another view is editing or comparing that image.
export function displayHistory(rows: Stored[]): GenerationHistoryItem[] {
  const live = new Set<string>()
  const result = rows.map(row=>{
    const {mediaV1,...meta}=row
    if (!mediaV1) return row
    return transform(meta,id=>{
      if (!id.startsWith(tag) || !Object.hasOwn(mediaV1,id)) return id
      const blob=mediaV1[id]
      if (!(blob instanceof Blob) || !allowed.test(blob.type)) return ''
      let entry=pool.get(id)
      if (!entry) {
        entry={id,blob,url:URL.createObjectURL(blob)}
        pool.set(id,entry); byUrl.set(entry.url,entry)
      }
      live.add(id)
      return entry.url
    })
  })
  for (const [id,item] of pool) if (!live.has(id)) {
    forgetPreview(item.url)
    URL.revokeObjectURL(item.url)
    byUrl.delete(item.url);pool.delete(id)
  }
  return result
}

// Convert only on an explicit transfer to a durable, self-contained editor or
// project. A blob: URL must never survive a browser restart in a saved recipe.
export async function durableHistoryMedia<T extends Stored | RecipeState>(row:T):Promise<T> {
  const media=(row as Stored).mediaV1
  const images = new Map<string,Blob>()
  transform(row,s=>{
    const blob=byUrl.get(s)?.blob ?? (media && Object.hasOwn(media,s) ? media[s] : undefined)
    if (blob instanceof Blob && allowed.test(blob.type)) images.set(s,blob)
    return s
  })
  if (!images.size) return row
  const strings=new Map<string,string>()
  for (const [key,blob] of images) strings.set(key,await blobToDataUrl(blob))
  const ready=transform(row,s=>strings.get(s) ?? s)
  delete (ready as Stored).mediaV1
  return ready
}

// Avoid JSON.stringify twice on multi-MiB strings during the upgrade. Reject
// exotic records rather than silently dropping a concurrent edit or binary data.
export function sameLegacyRecord(left:unknown,right:unknown):boolean {
  if(Object.is(left,right))return true
  if(!left || !right || typeof left!=='object' || typeof right!=='object')return false
  const proto=Object.getPrototypeOf(left)
  if(proto!==Object.getPrototypeOf(right))return false
  if(Array.isArray(left)){
    if(!Array.isArray(right)||left.length!==right.length)return false
  } else if(proto!==Object.prototype && proto!==null)return false
  const keys=Object.keys(left)
  return keys.length===Object.keys(right).length && keys.every(k=>Object.hasOwn(right,k) &&
    sameLegacyRecord((left as Record<string,unknown>)[k],(right as Record<string,unknown>)[k]))
}

// Use a compare-before-write transaction for upgrades. If the user edits or
// removes a record in another window while it is converted, that edit wins.
export async function readStoredHistory():Promise<Stored[]|undefined> {
  const rows=await idbRead<Stored[]>(HISTORY_KEY)
  if (!Array.isArray(rows)) return
  const files=new Map<string,Blob>()
  const changed=new Map<string,{before:Stored;after:Stored}>()
  try {
    for (const row of rows) {
      const next=await storeHistoryImage(row,files)
      if(next!==row) changed.set(row.id,{before:row,after:next})
    }
    if (!changed.size) return rows
    return await idbUpdate<Stored[]|undefined>(HISTORY_KEY,current=>{
      if (!current) return current
      let updated=false
      const result=current.map(item=>{
        const replacement=changed.get(item.id)
        if (!replacement || item.createdAt!==replacement.before.createdAt || item.mediaV1 ||
          !sameLegacyRecord(item,replacement.before)) return item
        updated=true
        return replacement.after
      })
      return updated ? result : current
    })
  } catch {
    // Quota pressure or an unsupported image codec is not a reason to hide
    // existing results, clear storage, or lose an unconfirmed task.
    return (await idbRead<Stored[]>(HISTORY_KEY).catch(()=>rows))
  }
}
