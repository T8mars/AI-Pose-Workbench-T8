import { localIdentity as projectSourceKey } from './localIdentity'
import type { GenerationHistoryItem, GenerationSnapshot, RecipeState, WorkPackSlot } from '@/types/gallery'
import { outputIsPrivate,isMarked,type PrivacyMarks } from './manualPrivacy'
import { historyMediaStatus } from './generationPrivacy'
import { safeWorkPrompt } from './workPack'
import { portableWorkRaster } from './workPackRaster'
import { blobToDataUrl } from './imageFiles'
import { editorOptions, type StudioDraft } from './studioDraft'
import { poseImagePath, referenceImageUrl, uploadedReferences } from './recipeImages'
import { activeCharacterViews } from './characterAngles'
import { mergeStoredConfig,DEFAULT_API_CONFIG } from '@/store/studioConfig'
import { PROVIDER_META } from '@/services/aiGenerator'

export const PROJECT_GALLERY_KEY='t8_project_gallery_v1'
export const PROJECT_GALLERY_CHANNEL='t8_project_gallery_v1'
export const PROJECT_LIMIT=40
export const PROJECT_NAME_LIMIT=40
export const PROJECT_ASSET_LIMIT=240
const SINGLE_LIMIT=26*1024*1024
const STORAGE_LIMIT=256*1024*1024
const catalogModel=(provider:GenerationHistoryItem['provider'],model:string)=>
  model!=='custom' && PROVIDER_META[provider].models.some(option=>option.value===model)
const empty = ():ProjectIndex=>({revision:0,projects:[],assets:[]})
export type Project = { id:string; name:string; createdAt:number; picks:{assetId:string;addedAt:number}[] }
export type ProjectAssetEntry = { folderDigest?:string; id:string; source:string; sourceDate:number; provider:GenerationHistoryItem['provider']; title:string;
  width:number; height:number; bytes:number; hidden:boolean; hasDraft:boolean }
export type ProjectIndex = { revision:number; projects:Project[]; assets:ProjectAssetEntry[] }
export type ProjectAsset = { entry:ProjectAssetEntry; output:GenerationHistoryItem; draft?:StudioDraft }

export const projectAssetKey=(id:string)=>'t8_project_asset_' + id

export { projectSourceKey }

export function readProjectIndex(value:unknown):ProjectIndex {
  if(value===undefined) return empty()
  const index=value as ProjectIndex
  if(!index || !Number.isSafeInteger(index.revision) || index.revision<0 || !Array.isArray(index.projects) ||
    !Array.isArray(index.assets) || index.projects.length>PROJECT_LIMIT || index.assets.length>PROJECT_ASSET_LIMIT ||
    index.projects.some(project=>!project || !/^[a-z0-9_-]{1,90}$/i.test(project.id) || typeof project.name!=='string' ||
      !Array.isArray(project.picks) || project.picks.some(pick=>!pick || typeof pick.assetId!=='string')) ||
    index.assets.some(asset=>!asset || !/^[a-z0-9_-]{1,90}$/i.test(asset.id) || !Number.isSafeInteger(asset.bytes) || asset.bytes<=0)) {
    throw new Error('项目成片架的数据无法读取，未更改。')
  }
  return index
}

function safeText(value:unknown,connections:readonly string[]) {
  if(typeof value!=='string') return ''
  const clean=safeWorkPrompt(value,connections)
  return clean === value.trim().normalize('NFKC').replace(/\r\n?/g,'\n') ? clean : ''
}

export function newProject(index:ProjectIndex,name:string,id:string,now:number,connections:readonly string[]) {
  const clean=safeText(name,connections)
  if(!clean || Array.from(clean).length>PROJECT_NAME_LIMIT) throw new Error('项目名称须为 1–40 字，不包含连接地址或凭据。')
  if(index.projects.length>=PROJECT_LIMIT) throw new Error('本机项目数量已达上限。')
  if(index.projects.some(project=>project.id===id || project.name.toLowerCase()===clean.toLowerCase())) throw new Error('已有同名项目。')
  return {...index,revision:index.revision+1,projects:[...index.projects,{id,name:clean,createdAt:now,picks:[]}]}
}

export function entryIsPrivate(entry:ProjectAssetEntry,marks:PrivacyMarks) {
  return entry.hidden || isMarked(marks,'result',entry.id) || Object.entries(marks).some(([name,flag])=>{
    const matched=/^(?:result|job):(.*)$/.exec(name)
    return flag && !!matched && projectSourceKey(matched[1])===entry.source
  })
}

export function localProjectImage(source:string) {
  const url=referenceImageUrl(source)
  if (/^data:image\/(?:png|jpe?g|webp);base64,[a-z\d+/=]+$/i.test(url)) return url
  if (/^\/(?:assets|img|thumbs)\/[\p{L}\p{N}_. /-]+\.(?:png|jpe?g|webp)$/iu.test(url) &&
      !url.includes('//') && !url.split('/').some(part=>part==='.' || part==='..')) return url
}

async function freezeRaster(url:string) {
  const source=localProjectImage(url)
  if(!source) throw new Error('项目只接收可读取的本机图片。请先保存成片。')
  const r=await fetch(source,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!r.ok) throw new Error('无法读取项目的本机图片。')
  const image=await portableWorkRaster(await r.blob())
  return {url:await blobToDataUrl(image.blob),width:image.width,height:image.height,bytes:image.blob.size}
}

function knownLocalRefs(recipe:RecipeState,provider:GenerationHistoryItem['provider']) {
  const entries: Array<{slot:WorkPackSlot;url:string}>=[]
  if(recipe.portrait)entries.push({slot:'portrait',url:recipe.portrait.原图||recipe.portrait.缩略图})
  if(recipe.costume)entries.push({slot:'costume',url:recipe.costume.预览图||recipe.costume.原图||recipe.costume.缩略图})
  if(recipe.pose)entries.push({slot:'pose',url:poseImagePath(recipe.pose)})
  for(const r of recipe.extraImages||[])entries.push({slot:'extra',url:r.url})
  // Switching channels can leave dormant node images in the editor recipe.
  if(provider==='comfyui')for(const r of Object.values(recipe.workflowImages||{}))entries.push({slot:'workflow',url:r.url})
  return entries
}

function optionsTextIsSafe(value:unknown,connections:readonly string[],registeredModel?:string,key=''):boolean {
  if(value===undefined || value===null || typeof value==='boolean' || typeof value==='number')return true
  if(typeof value==='string')return value==='' || (key==='model'&&registeredModel===value) ||
    (key==='workflowId' && /^\d+-[\da-f]+-[\da-f]+$/.test(value)) || Boolean(safeText(value,connections))
  return !Array.isArray(value) && typeof value==='object' && Object.entries(value).every(([k,v])=>
    (k.length<=80 && /^[a-z\d_.:-]+$/i.test(k) && !['__proto__','prototype','constructor'].includes(k) && optionsTextIsSafe(v,connections,registeredModel,k)))
}

async function freezeDraft(snap:GenerationSnapshot, source:GenerationHistoryItem, refs:{slot:WorkPackSlot;imageUrl:string}[],
  allowComplete:boolean, connections:readonly string[], privateLocal:boolean,raster:typeof freezeRaster):Promise<StudioDraft|undefined> {
  if(!allowComplete || snap.recipe.editBranch) return undefined
  const provider=snap.settings.activeProvider
  if(provider!==source.provider || !Object.hasOwn(DEFAULT_API_CONFIG.providers,provider))return undefined
  const selected=snap.models?.[provider]
  const registered=selected&&catalogModel(provider,selected.model)
  // A catalog model ID can be longer than the credential detector's limit.
  // Only match exact registered IDs; never exempt custom models or free text.
  if(!selected || (!registered&&(provider==='seedance'||!safeText(selected.model,connections))) ||
    (selected.customModel && !safeText(selected.customModel,connections)))return undefined
  const prompt=safeText(snap.prompt,connections)
  if(!prompt && snap.prompt.trim())return undefined
  const config=mergeStoredConfig({...snap.settings,providers:{[provider]:{model:selected.model,customModel:selected.customModel}}})
  const options=editorOptions(config,true)
  // A one-provider project is not a legacy Gemini-only installation. Preserve
  // the validated snapshot channel even when its selected model was the default.
  options.activeProvider=provider
  options.models={[provider]:{model:selected.model,customModel:selected.customModel||''}}
  if(provider==='seedance') options.seedance={[selected.model]:options.seedance[selected.model]}
  else options.seedance={}
  const parameters=options.parameters
  const only=parameters&&Object.entries(parameters).find(([key])=>key===provider)
  options.parameters=only?Object.fromEntries([only]):undefined
  options.oneProvider=true
  options.styleCardNote=undefined
  if(!optionsTextIsSafe(options,connections,registered?selected.model:undefined))return undefined
  const restore:RecipeState={portrait:null,costume:null,pose:null,extraImages:[],...(privateLocal?{privateLocal:true as const}:{})}
  const compatibleWorkflow=provider==='comfyui'?options.parameters?.comfyui?.workflowId:undefined
  if(provider==='comfyui'&&!compatibleWorkflow)return undefined
  const workflowKeys=provider==='comfyui'?Object.keys(snap.recipe.workflowImages||{}):[]
  if(workflowKeys.length>0 && snap.recipe.workflowImagesIdentity!==compatibleWorkflow)return undefined
  let workflowPos=0,extraPos=0
  for(const ref of refs){
    if(ref.slot==='extra'){
      const purpose=snap.recipe.extraImages?.[extraPos++]?.purpose
      restore.extraImages!.push({id:crypto.randomUUID(),name:'项目参考',url:ref.imageUrl,...(purpose?{purpose}:{})})
    }
    else if(ref.slot==='workflow'){
      const key=workflowKeys[workflowPos++]
      if(!key || !/^[a-z\d_:-]{1,80}$/i.test(key) || key==='__proto__')return undefined
      const previous=snap.recipe.workflowImages?.[key]
      restore.workflowImages={...restore.workflowImages,[key]:{id:crypto.randomUUID(),name:'项目参考',url:ref.imageUrl,
        ...(previous?.role==='character_sheet'?{role:'character_sheet' as const}:{})}}
      restore.workflowImagesIdentity=compatibleWorkflow
    } else {
      const label=ref.slot==='portrait'?snap.recipe.portrait?.标题:ref.slot==='costume'?snap.recipe.costume?.服装名称:snap.recipe.pose?.姿势名称
      Object.assign(restore,{[ref.slot]:uploadedReferences(safeText(label,connections)||'项目参考',ref.imageUrl,0,0,0)[ref.slot]})
    }
  }
  if(snap.recipe.characterAngles){
    const angles=activeCharacterViews(snap.recipe)
    if(!restore.portrait||!angles.length)return undefined
    try{
      restore.characterAngles={portraitId:restore.portrait.id,views:await Promise.all(angles.map(async v=>({...v,png:(await raster(v.png)).url})))}
    }catch{return undefined}
  }
  return {recipe:restore,options,prompt}
}

export async function freezeProjectAsset(source:GenerationHistoryItem,id:string,marks:PrivacyMarks,connections:readonly string[],
  raster=freezeRaster):Promise<ProjectAsset>{
  const image=await raster(source.imageUrl)
  const hidden=outputIsPrivate(source,marks)||historyMediaStatus(source)==='restricted'
  const authorPrivate=outputIsPrivate(source,marks)
  const title=Array.from(safeText(source.recipeSummary,connections)).slice(0,80).join('')||'项目成片'
  const pinnedProvider=Object.hasOwn(DEFAULT_API_CONFIG.providers,source.provider)?source.provider:'comfyui'
  const model=catalogModel(pinnedProvider,source.model) ? source.model : safeText(source.model,connections)||'local-work-pack'
  const output:GenerationHistoryItem={id,createdAt:source.createdAt,provider:pinnedProvider,model,
    recipeSummary:title,imageUrl:image.url,prompt:safeText(source.prompt,connections),...(hidden?{privateLocal:true as const}:{})}
  const wanted=source.snapshot?.recipe?knownLocalRefs(source.snapshot.recipe,source.provider):source.importedWork?.refs.map(x=>({slot:x.slot,url:x.imageUrl}))||[]
  const refs:{slot:WorkPackSlot;imageUrl:string}[]=[]
  let reusable=wanted.length<=12
  const cache=new Map<string,string>()
  for(const ref of wanted.slice(0,12)){
    const local=localProjectImage(ref.url)
    if(!local){reusable=false;continue}
    // Keep canonical builtin paths; freeze embedded local uploads without reusing source metadata.
    try {
      const ready=cache.get(local) || (local.startsWith('data:')?(await raster(local)).url:local)
      cache.set(local,ready)
      refs.push({slot:ref.slot,imageUrl:ready})
    } catch { reusable=false }
  }
  output.importedWork={restricted:hidden,refs}
  const draft=source.snapshot?await freezeDraft(source.snapshot,source,refs,reusable,connections,authorPrivate,raster):undefined
  const entry:ProjectAssetEntry={id,source:projectSourceKey(source.id),sourceDate:source.createdAt,provider:pinnedProvider,
    title,width:image.width,height:image.height,bytes:1,hidden,hasDraft:!!draft}
  const bytes=jsonFootprint({output,draft,entry})
  if(bytes>SINGLE_LIMIT)throw new Error('此成片与参考占用过大，未加入项目。')
  return {entry:{...entry,bytes},output,draft}
}

/** Logical JSON bytes, not quota reclamation. Avoid materializing an entire document just to count base64 strings. */
export function jsonFootprint(value:unknown):number {
  if(typeof value==='string'){
    if(value.startsWith('data:image/') && /^[a-z\d+/:;,=-]+$/i.test(value))return 2+value.length
    let n=2
    for(let i=0;i<value.length;i++){
      const x=value.charCodeAt(i)
      if(x===34||x===92||x===8||x===9||x===10||x===12||x===13)n+=2
      else if(x<32)n+=6
      else if(x<128)n++
      else if(x<2048)n+=2
      else if(x>=0xd800&&x<=0xdbff&&value.charCodeAt(i+1)>=0xdc00&&value.charCodeAt(i+1)<=0xdfff){n+=4;i++}
      else if(x>=0xd800&&x<=0xdfff)n+=6
      else n+=3
    }
    return n
  }
  if(value===null||value===undefined)return 4
  if(value instanceof Blob)return value.size
  if(typeof value==='number'||typeof value==='boolean')return (JSON.stringify(value)??'null').length
  if(Array.isArray(value))return 2+Math.max(0,value.length-1)+value.reduce<number>((n,v)=>n+jsonFootprint(v),0)
  const parts=Object.entries(value).filter(([,v])=>v!==undefined)
  return 2+Math.max(0,parts.length-1)+parts.reduce((n,[k,v])=>n+jsonFootprint(k)+1+jsonFootprint(v),0)
}

export function addProjectAsset(index:ProjectIndex,projectId:string,entry:ProjectAssetEntry,now:number){
  const project=index.projects.find(x=>x.id===projectId)
  if(!project)throw new Error('此项目已不存在。')
  const reuse=index.assets.find(x=>x.source===entry.source&&x.sourceDate===entry.sourceDate)
  const asset=reuse||entry
  if(project.picks.some(pick=>pick.assetId===asset.id))return {index,asset,write:false}
  if(!reuse && (index.assets.length>=PROJECT_ASSET_LIMIT||index.assets.reduce((n,x)=>n+x.bytes,0)+entry.bytes>STORAGE_LIMIT)){
    throw new Error('本机项目容量已达上限。')
  }
  return {index:{...index,revision:index.revision+1,assets:reuse?index.assets:[...index.assets,entry],
    projects:index.projects.map(x=>x!==project?x:{...x,picks:[{assetId:asset.id,addedAt:now},...x.picks]})},asset,write:!reuse}
}

export function removeProjectPick(index:ProjectIndex,projectId:string,assetId:string) {
  const selected=index.projects.find(p=>p.id===projectId)
  if(!selected?.picks.some(x=>x.assetId===assetId))return {index,deleteAsset:false}
  const projects=index.projects.map(p=>p!==selected?p:{...p,picks:p.picks.filter(x=>x.assetId!==assetId)})
  const deleteAsset=!projects.some(p=>p.picks.some(x=>x.assetId===assetId))
  return {index:{...index,revision:index.revision+1,projects,assets:deleteAsset?index.assets.filter(a=>a.id!==assetId):index.assets},deleteAsset}
}
