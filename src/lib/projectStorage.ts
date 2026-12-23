import { idbReadMany,idbUpdateMany } from './idbStorage'
import { addProjectAsset,entryIsPrivate,freezeProjectAsset,jsonFootprint,newProject,PROJECT_GALLERY_CHANNEL,PROJECT_GALLERY_KEY,
  projectAssetKey,projectSourceKey,readProjectIndex,removeProjectPick,type ProjectAsset,type ProjectIndex } from './projectGallery'
import { DRAFT_UNDO_KEY,type StudioDraft } from './studioDraft'
import { NAMED_DRAFTS_KEY,type NamedDraft } from './namedDrafts'
import { BATCH_STORAGE_KEY,seedanceQueue,type StoredSeedanceQueue } from './seedanceBatch'
import { TASK_STORAGE_KEY,type ActiveTask } from './generationTask'
import { PRIVACY_MARKS_KEY,outputIsPrivate,type PrivacyMarks } from './manualPrivacy'
import { durableHistoryMedia } from './historyMedia'
import { historyMediaStatus } from './generationPrivacy'
import type { GenerationHistoryItem,RecipeState } from '@/types/gallery'

export const PROJECT_HISTORY_KEY='pose_atlas_history_v3'
const RECIPE_KEY='pose_atlas_recipe_v3'
const lockedOutput=(item:GenerationHistoryItem,marks:PrivacyMarks)=>
  outputIsPrivate(item,marks)||historyMediaStatus(item)==='restricted'

export function announceProjects() {
  if(typeof BroadcastChannel==='undefined')return
  const bus=new BroadcastChannel(PROJECT_GALLERY_CHANNEL)
  bus.postMessage(null)
  bus.close()
}

export async function readGallery(){
  const [stored]=await idbReadMany([PROJECT_GALLERY_KEY])
  return readProjectIndex(stored)
}

export async function createProject(name:string,connections:readonly string[]){
  const id='project-'+crypto.randomUUID()
  await idbUpdateMany([PROJECT_GALLERY_KEY],([raw])=>({
    writes:[[PROJECT_GALLERY_KEY,newProject(readProjectIndex(raw),name,id,Date.now(),connections)]],
    result:id,
  }))
  announceProjects()
  return id
}

export async function attachProjectHistory(projectId:string,historyId:string,safe:boolean,connections:readonly string[]) {
  const [saved,marks]=await idbReadMany([PROJECT_HISTORY_KEY,PRIVACY_MARKS_KEY])
  const source=(saved as GenerationHistoryItem[]|undefined)?.find(x=>x.id===historyId)
  if(!source)throw new Error('这张成片已不在历史中。')
  if(safe && lockedOutput(source,(marks||{}) as PrivacyMarks))throw new Error('这份草稿含私密内容，请先解锁当前会话。')
  const pin=await freezeProjectAsset(await durableHistoryMedia(source),'project-art-'+crypto.randomUUID(),(marks||{}) as PrivacyMarks,connections)
  const assetKey=projectAssetKey(pin.entry.id)
  const result=await idbUpdateMany([PROJECT_GALLERY_KEY,PROJECT_HISTORY_KEY,PRIVACY_MARKS_KEY,assetKey],([raw,history,newMarks,collision])=>{
    const latest=(history as GenerationHistoryItem[]|undefined)?.find(x=>x.id===historyId)
    if(!latest || JSON.stringify(latest)!==JSON.stringify(source))throw new Error('历史记录已变化，请重新选择成片。')
    const hidden=lockedOutput(latest,(newMarks||{}) as PrivacyMarks)
    if(safe && hidden)throw new Error('这份草稿含私密内容，请先解锁当前会话。')
    if(collision)throw new Error('项目成片架的数据无法读取，未更改。')
    if(hidden && !pin.entry.hidden){
      pin.entry.hidden=true
      pin.output.privateLocal=true
      if(pin.draft)pin.draft.recipe.privateLocal=true
    }
    const index=readProjectIndex(raw)
    const next=addProjectAsset(index,projectId,pin.entry,Date.now())
    return {writes:[...(index===next.index?[]:[[PROJECT_GALLERY_KEY,next.index] as const]),...(next.write?[[assetKey,pin] as const]:[])],result:next.asset.id}
  })
  announceProjects()
  return result
}

export async function readProjectWork(projectId:string,assetId:string,safe:boolean) {
  const [raw,marks,output]=await idbReadMany([PROJECT_GALLERY_KEY,PRIVACY_MARKS_KEY,projectAssetKey(assetId)])
  const index=readProjectIndex(raw)
  const asset=index.assets.find(x=>x.id===assetId)
  if(!asset || !output || !index.projects.some(x=>x.id===projectId&&x.picks.some(pick=>pick.assetId===assetId)))throw new Error('项目选片已移除。')
  const isPrivate=entryIsPrivate(asset,(marks||{}) as PrivacyMarks)
  if(safe&&isPrivate)throw new Error('这份草稿含私密内容，请先解锁当前会话。')
  const body=output as ProjectAsset
  if(isPrivate){
    body.output.privateLocal=true
    if(body.draft)body.draft.recipe.privateLocal=true
  }
  return body
}

export async function detachProjectWork(projectId:string,assetId:string,safe:boolean){
  const key=projectAssetKey(assetId)
  await idbUpdateMany([PROJECT_GALLERY_KEY,PRIVACY_MARKS_KEY,key],([raw,marks])=>{
    const index=readProjectIndex(raw)
    const asset=index.assets.find(x=>x.id===assetId)
    if(safe&&asset&&entryIsPrivate(asset,(marks||{}) as PrivacyMarks))throw new Error('这份草稿含私密内容，请先解锁当前会话。')
    const next=removeProjectPick(index,projectId,assetId)
    return {writes:index!==next.index?[[PROJECT_GALLERY_KEY,next.index]]:[],deletes:next.deleteAsset?[key]:[],result:null}
  })
  announceProjects()
}

export type CleanupItem={id:string;title:string;createdAt:number;bytes:number}
export type CleanupPreview={rows:CleanupItem[];protectedCount:number;historyBytes:number;projectBytes:number;
  /** Only held in a modal instance and never written / exported. */
  observed:GenerationHistoryItem[];protection:string;projectRevision:number}
export type CleanupInputs = {history:GenerationHistoryItem[]; index:ProjectIndex; draft?:RecipeState; undo?:StudioDraft;
  named:NamedDraft[]; job?:ActiveTask; queue?:StoredSeedanceQueue; marks:PrivacyMarks }

function protectedHistoryIDs(input:CleanupInputs,safe:boolean) {
  const protectedIDs=new Set<string>()
  // Project entries have independent copies, but their still-present history rows are not bulk-deleted.
  const picks=new Set(input.index.assets.map(x=>x.source))
  const take=(recipe?:RecipeState)=>{if(recipe?.editBranch?.parentId)protectedIDs.add(recipe.editBranch.parentId)}
  take(input.draft);take(input.undo?.recipe);take(input.job?.snapshot?.recipe)
  for(const row of input.named)take(row.draft.recipe)
  for(const batch of seedanceQueue(input.queue).batches){
    for(const item of batch.items.filter(item=>!['done','failed'].includes(item.status))){
      take((item.variant?.snapshot??batch.snapshot).recipe)
      if(item.resultId)protectedIDs.add(item.resultId)
    }
  }
  for(const item of input.history){
    const edit=item.snapshot?.recipe?.editBranch
    if(edit?.parentId)protectedIDs.add(edit.parentId)
    if(item.retained||picks.has(projectSourceKey(item.id))||edit||item.snapshot?.comfyTrial||(safe&&lockedOutput(item,input.marks)))protectedIDs.add(item.id)
  }
  return protectedIDs
}

function protectionKey(ids:Set<string>) { return JSON.stringify([...ids].sort()) }

export function previewHistoryCleanup(input:CleanupInputs,safe:boolean):CleanupPreview{
  const protectedIDs=protectedHistoryIDs(input,safe)
  let historyBytes=2
  const rows:CleanupItem[]=[]
  for(const record of input.history){
    const bytes=jsonFootprint(record)
    historyBytes+=bytes+1
    if(!protectedIDs.has(record.id)) rows.push({id:record.id,title:record.recipeSummary,createdAt:record.createdAt,bytes})
  }
  return {rows,protectedCount:input.history.length-rows.length,
    historyBytes,projectBytes:input.index.assets.reduce((n,asset)=>n+asset.bytes,0),
    observed:input.history,protection:protectionKey(protectedIDs),projectRevision:input.index.revision}
}

export function applyHistoryCleanup(input:CleanupInputs,preview:CleanupPreview,ids:readonly string[],safe:boolean) {
  const allowed=new Set(preview.rows.map(x=>x.id))
  const selected=new Set(ids)
  if(!selected.size || selected.size!==ids.length || [...selected].some(id=>!allowed.has(id)))throw new Error('请选择预览中的可清理记录。')
  const nowProtected=protectedHistoryIDs(input,safe)
  const changed=()=>{throw new Error('记录或依赖已变化，请重新预览后再确认。')}
  if(input.index.revision!==preview.projectRevision || protectionKey(nowProtected)!==preview.protection ||
    input.history.length!==preview.observed.length || input.history.some((row,i)=>row.id!==preview.observed[i].id ||
    row.createdAt!==preview.observed[i].createdAt || (selected.has(row.id)&&JSON.stringify(row)!==JSON.stringify(preview.observed[i]))))changed()
  if(ids.some(id=>nowProtected.has(id)))changed()
  return input.history.filter(row=>!selected.has(row.id))
}

const cleanupKeys=[PROJECT_HISTORY_KEY,PROJECT_GALLERY_KEY,RECIPE_KEY,DRAFT_UNDO_KEY,NAMED_DRAFTS_KEY,TASK_STORAGE_KEY,BATCH_STORAGE_KEY,PRIVACY_MARKS_KEY] as const
function cleanupInputs([history,projects,draft,undo,named,job,queue,marks]:readonly unknown[]):CleanupInputs {
  return {history:Array.isArray(history)?history:[],index:readProjectIndex(projects),draft:draft as RecipeState,undo:undo as StudioDraft,
    named:Array.isArray(named)?named:[],job:job as ActiveTask,queue:queue as StoredSeedanceQueue,marks:(marks||{}) as PrivacyMarks}
}

export async function readCleanup(safe:boolean) {
  return previewHistoryCleanup(cleanupInputs(await idbReadMany(cleanupKeys)),safe)
}

export async function commitCleanup(preview:CleanupPreview,ids:string[],safe:boolean){
  return idbUpdateMany(cleanupKeys,raw=>{
    const next=applyHistoryCleanup(cleanupInputs(raw),preview,ids,safe)
    return {writes:[[PROJECT_HISTORY_KEY,next]],result:next}
  })
}
