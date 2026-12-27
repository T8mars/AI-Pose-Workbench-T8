import type { GenerationHistoryItem } from '@/types/gallery'
import type { OutputProof } from './batchDisk'
import { BATCH_STORAGE_KEY, seedanceQueue, type SeedanceBatch, type StoredSeedanceQueue } from './seedanceBatch'
import { HISTORY_KEY, historyImageHandle } from './historyMedia'
import { PRIVACY_MARKS_KEY, type PrivacyMarks } from './manualPrivacy'
import { idbReadMany, idbUpdateMany } from './idbStorage'
import { readReviews, reviewKey, reviewChange, SURVEY_KEY, type Review, type Reviews } from './photoSurvey'
import { decideFolder, folderReviewKey, folderSlots, folderSnapshot, hasPassed, readFolderMarks, readFolderPhoto, scanFolder, sameFile } from './folderSurvey'
import { localImage, exposureName } from './passedPhotos'
import { portableWorkRaster } from './workPackRaster'
import { blobToDataUrl } from './imageFiles'
import { addProjectAsset, freezeProjectAsset, PROJECT_GALLERY_KEY, projectAssetKey, readProjectIndex } from './projectGallery'
import { announceProjects } from './projectStorage'

export type FolderOrigin={batch:SeedanceBatch; proof:OutputProof; live:()=>boolean}
export type Comparison={directory:boolean; history:boolean; review?:Review; key:string}
const common=[BATCH_STORAGE_KEY,HISTORY_KEY,PRIVACY_MARKS_KEY] as const
function stale():never{throw Error('文件或选择已变化，请重新核对。')}

// Also runs *inside* the write transaction. No mark or new asset if access,
// origin, task, exposure or the persisted history handle has just changed.
function ownerState({batch,proof,live}:FolderOrigin,[raw,entries,privateMarks]:readonly unknown[]) {
  const found=seedanceQueue(raw as StoredSeedanceQueue).batches.filter(b=>b.id===batch.id)
  const latest=found[0]
  const history=(entries??[]) as GenerationHistoryItem[]
  if(!live()||found.length!==1||latest.folder?.token!==batch.folder?.token||latest.createdAt!==batch.createdAt||
    !Array.isArray(history)|| (privateMarks!==undefined&&(!privateMarks||typeof privateMarks!=='object'||Array.isArray(privateMarks))))stale()
  const slots=folderSlots(latest,history,(privateMarks??{}) as PrivacyMarks)
  const entry=slots.find(r=>r.id===proof.id)
  if(!entry?.available||entry.exposure?.round!==proof.round||entry.exposure.copy!==proof.copy)stale()
  return history
}
async function recheck({batch,proof,live}:FolderOrigin) {
  const {slots}=await folderSnapshot(batch)
  if(!live())stale()
  const [entry]=await scanFolder(batch,slots.filter(row=>row.id===proof.id))
  if(!live()||!sameFile(proof,entry?.proof))stale()
}
const keys=(batch:SeedanceBatch)=>[...common,folderReviewKey(batch),SURVEY_KEY]
function compare(source:FolderOrigin,item:GenerationHistoryItem,values:readonly unknown[]){
  const history=ownerState(source,values)
  const current=history.find(h=>h.id===source.proof.id)
  if(!current||current.id!==item.id||current.batchId!==item.batchId||current.createdAt!==item.createdAt||
    current.imageUrl!==historyImageHandle(item.imageUrl))stale()
  const directory=readFolderMarks(values[3])
  const reviews=readReviews(values[4] as Reviews)
  const key=reviewKey(item)
  const review=reviews[key]
  const view:Comparison={key,review,directory:hasPassed(directory,source.proof),history:!!review?.pass}
  return {view,directory,reviews,history}
}
export async function inspectChoice(source:FolderOrigin,item:GenerationHistoryItem){
  const data=localImage(item.imageUrl)
  if(!data||data.size!==source.proof.size||!source.live())stale()
  const bytes=await (await data.read()).arrayBuffer()
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==source.proof.sha)stale()
  await recheck(source)
  return compare(source,item,await idbReadMany(keys(source.batch))).view
}
export async function adoptChoice(source:FolderOrigin,item:GenerationHistoryItem,seen:Comparison,from:'directory'|'history'){
  if(seen.history===seen.directory||JSON.stringify(await inspectChoice(source,item))!==JSON.stringify(seen))stale()
  return idbUpdateMany(keys(source.batch),values=>{
    const {view,directory,reviews,history}=compare(source,item,values)
    if(JSON.stringify(view)!==JSON.stringify(seen))stale()
    if(from==='directory'){
      const updated=reviewChange(reviews,item,'pass',history)
      return {writes:[[SURVEY_KEY,updated]],result:{directory,reviews:updated}}
    }
    const changed=decideFolder(directory,[{proof:source.proof,pass:view.history}])
    return {writes:[[folderReviewKey(source.batch),changed]],result:{directory:changed,reviews}}
  })
}

// Deliberately picture-only: an evicted history row cannot be recreated
// from a queue label or an old prompt. Never retain a path or folder token.
export async function attachFolderPhoto(projectId:string,source:FolderOrigin) {
  const {batch,proof,live}=source
  await recheck(source)
  const blob=await readFolderPhoto(batch,proof,false,live)
  const asset=await freezeProjectAsset({
    id:proof.id,createdAt:batch.createdAt,provider:batch.snapshot.settings.activeProvider,
    model:'local-output',prompt:'',recipeSummary:exposureName(proof.round,proof.copy),imageUrl:'',
  },'project-art-'+crypto.randomUUID(),{},[],async()=>{
    const image=await portableWorkRaster(blob)
    return {url:await blobToDataUrl(image.blob),width:image.width,height:image.height,bytes:image.blob.size}
  })
  asset.entry.folderDigest=proof.sha
  const key=projectAssetKey(asset.entry.id)
  await recheck(source)
  await idbUpdateMany([...common,PROJECT_GALLERY_KEY,key],values=>{
    ownerState(source,values)
    if(values[4])stale()
    const index=readProjectIndex(values[3])
    const next=addProjectAsset(index,projectId,asset.entry,Date.now())
    if(next.asset.folderDigest!==proof.sha)stale()
    return {writes:[...(index!==next.index?[[PROJECT_GALLERY_KEY,next.index] as const]:[]),
      ...(next.write?[[key,asset] as const]:[])],result:true}
  })
  announceProjects()
}
