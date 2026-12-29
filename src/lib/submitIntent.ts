import type { ApiConfig, CharacterAngleView, RecipeState } from '@/types/gallery'
import { itemKey } from './photoPlan'
import { seedanceModel, seedancePayload } from '../services/seedanceModels'
import { channelReferencePlan } from './referenceRoles'

// Ephemeral, local to one window. Do not persist, log, or include credentials.
// Keep big image strings by reference, never stringify entire data URLs into a key.
export type Intent=readonly (string|undefined)[]
export function submissionIntent(
  cfg:ApiConfig,r:RecipeState,prompt:string,count:number,hold=false,scope='',
  angles:readonly {id:string;view:CharacterAngleView}[]=[],
):Intent{
  const provider=cfg.activeProvider
  const {model,customModel}=cfg.providers[provider]
  const id=model==='custom'?customModel.trim():model
  const body=provider==='seedance'?cfg.seedanceParams[id]:
    provider==='qwen'?cfg.qwenParams:provider==='gpt'?cfg.gptParams:
    provider==='doubao'?cfg.doubaoParams:provider==='gemini'?cfg.geminiParams:
    provider==='pixai'?cfg.pixaiParams:provider==='comfyui'?cfg.comfyuiParams:undefined
  let effective:unknown=body
  if(provider==='seedance'){
    const m=seedanceModel(id)
    if(m)try{
      const n=channelReferencePlan(cfg,r).length
      effective=seedancePayload(m,prompt,Array<string>(n).fill('ref'),cfg.seedanceParams[id])
    }catch{/* retain the active options for incomplete drafts */}
  }
  const mask=r.editBranch?.target==='mask'?r.editBranch:undefined
  // These are the ports actually matched by characterAnglePlan. "enabled"
  // defaults to undefined, not true. Don't include unused views in a cloud job.
  const views=provider==='comfyui'&&!mask?angles.flatMap(({id,view})=>[id,view.kind,view.png]):[]
  return [
    provider,id,prompt.trim(),JSON.stringify([count,hold,scope,cfg.sendStitchedSheet,effective]),
    itemKey(r.portrait),r.portrait?.原图,itemKey(r.costume),r.costume?.原图,itemKey(r.pose),r.pose?.原图,
    mask?.referenceId,mask?.maskPng,mask?.template,mask?.targetColor,mask?.checkpoint,
    mask&&JSON.stringify([mask.width,mask.height,mask.seed,mask.denoise,mask.cloudProvider]),
    ...views,
    ...(r.extraImages??[]).flatMap(x=>[x.id,x.purpose,x.url]),
    ...(provider==='comfyui'?Object.entries(r.workflowImages??{}).flatMap(([id,x])=>[id,x.url]):[]),
  ]
}
export function sameIntent(a:Intent,b:Intent) {
  return a.length===b.length && a.every((v,i)=>v===b[i])
}

// Acquire synchronously before a save can yield. On a failed preflight/write
// release immediately. After acceptance deduplicate only the same short burst.
export function submissionGate(clock=()=>performance.now(),ttl=650) {
  let recent:{key:Intent;at?:number}[]=[]
  let timer:ReturnType<typeof setTimeout>|undefined
  return (key:Intent)=>{
    const now=clock()
    recent=recent.filter(row=>row.at===undefined || now-row.at<ttl)
    if(recent.some(row=>sameIntent(row.key,key)))return undefined
    // While storage is slow a claim is in flight, not expired. Only a
    // completed write gets a short grace window; failed writes can retry.
    const claim:{key:Intent;at?:number}={key}
    recent.push(claim)
    let finished=false
    return (success:boolean)=>{
      if(finished)return
      finished=true
      if(!success){recent=recent.filter(row=>row!==claim);return}
      claim.at=clock()
      clearTimeout(timer)
      timer=setTimeout(()=>{recent=recent.filter(row=>row.at===undefined)},ttl+5)
    }
  }
}
