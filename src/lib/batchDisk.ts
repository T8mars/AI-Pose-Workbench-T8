import { ownedHistoryImage } from './historyMedia'
import { outputIsPrivate, jobIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { historyMediaStatus, recipeHasRestrictedReference } from './generationPrivacy'
import type { GenerationHistoryItem } from '@/types/gallery'
import type { SeedanceBatch, BatchItem } from './seedanceBatch'

export interface BatchFolder { token:string; folder:string }
export type DiskState = 'saved'|'missing'|'full'|'conflict'|'excluded'|'unavailable'
type OutputKey={token:string;batchId:string}
type Reply<T> = Partial<T> & {error?:string}
export type OutputIdentity={id:string; round:number; copy:number}
export type OutputProof=OutputIdentity & {size:number; sha:string; ext:string}
export type OutputIssue=OutputIdentity & {reason:'missing'|'changed'|'receipt'|'unverified'}
export interface BatchOutput {
  catalog?:(args:OutputKey & {items:OutputIdentity[];details?:boolean})=>Promise<Reply<{verified:OutputProof[];unavailable?:OutputIssue[]}>>
  picture?:(args:OutputKey & OutputProof & {preview:boolean})=>Promise<Reply<{data:Uint8Array;sha:string}>>
  choose:(args:{batchId:string;items:{id:string;round:number;copy:number}[]})=>Promise<Reply<BatchFolder & {cancelled:boolean}>>
  stage:(args:OutputKey & {id:string;data:Uint8Array})=>Promise<Reply<{handle:string}>>
  publish:(handle:string)=>Promise<Reply<{saved:boolean}>>
  cancel:(handle:string)=>Promise<unknown>
  audit:(key:OutputKey)=>Promise<Reply<{verified:string[]}>>
  reveal:(key:OutputKey)=>Promise<Reply<{ok:boolean}>>
}
declare global { interface Window { batchOutput?: BatchOutput } }

export function diskBlocked(item:BatchItem) {
  return !!item.disk && item.disk!=='saved' && item.disk!=='excluded'
}

export function folderKey(batch:SeedanceBatch) {
  if(!batch.folder) throw Error('未选择成片目录。')
  return {token:batch.folder.token,batchId:batch.id}
}

export async function chooseBatchFolder(batch:SeedanceBatch, desktop=window.batchOutput):Promise<BatchFolder> {
  if(!desktop)throw Error('本批存到文件夹仅支持桌面版。')
  const items=batch.items.map((row,i)=>({id:row.id,round:row.exposure?.round??i+1,copy:row.exposure?.copy??1}))
  const response=await desktop.choose({batchId:batch.id,items})
  if(response.cancelled)throw Error('已取消选择文件夹，未提交本批任务。')
  if(!response.token||!response.folder||response.error)throw Error('无法创建独立成片目录，请检查位置、权限和剩余空间。')
  return {token:response.token,folder:response.folder}
}

type Permission = ()=>Promise<{safeMode:boolean;marks:PrivacyMarks}>
export async function mayWrite(batch:SeedanceBatch,item:BatchItem,image:GenerationHistoryItem|undefined,permission:Permission) {
  const {safeMode,marks}=await permission()
  const recipe=(item.variant?.snapshot??batch.snapshot).recipe
  if(jobIsPrivate(item.id,recipe,marks)||safeMode&&recipeHasRestrictedReference(recipe))return false
  if(image&&(image.id!==item.id || image.batchId!==batch.id || outputIsPrivate(image,marks) ||
    safeMode&&historyMediaStatus(image)==='restricted'))return false
  return true
}

const report=(code?:string):DiskState=>code==='ENOSPC'?'full':code==='CONFLICT'?'conflict':
  ['ENOENT','EPERM','EACCES','VOLUME','INVALID'].includes(code??'')?'unavailable':'missing'

/** Only locally owned rasters. Never forward a vendor URL, original request or
 * reference to Electron; do not re-encode generated originals as thumbnails. */
async function localOutput(url:string) {
  const blob=ownedHistoryImage(url)
  if(blob&&blob.size<=40*1024*1024)return new Uint8Array(await blob.arrayBuffer())
  if(!/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/i.test(url)||url.length>56*1024*1024)throw Error('not-local')
  return new Uint8Array(await (await fetch(url)).arrayBuffer())
}

export async function writeBatchImage(batch:SeedanceBatch,item:BatchItem,image:GenerationHistoryItem,permission:Permission,
    desktop=window.batchOutput):Promise<DiskState> {
  if(!desktop||!batch.folder)return 'unavailable'
  let handle:string|undefined
  try {
    if(!await mayWrite(batch,item,image,permission))return 'excluded'
    const data=await localOutput(image.imageUrl)
    if(!await mayWrite(batch,item,image,permission))return 'excluded'
    const prepared=await desktop.stage({...folderKey(batch),id:item.id,data})
    handle=prepared.handle
    if(!handle||prepared.error)return report(prepared.error)
    if(!await mayWrite(batch,item,image,permission))return 'excluded'
    const result=await desktop.publish(handle)
    if(!result.saved)return report(result.error)
    handle=undefined
    return 'saved'
  } catch {return 'missing'}
  finally {if(handle)await desktop.cancel(handle).catch(()=>{})}
}

// Serialize original-file writes so a parallel shoot does not duplicate all
// high-resolution originals in IPC at once. This is independent of API limits.
let tail:Promise<unknown>=Promise.resolve()
export function queueBatchImage(...args:Parameters<typeof writeBatchImage>) {
  const next=tail.then(()=>writeBatchImage(...args))
  tail=next.catch(()=>{})
  return next
}
