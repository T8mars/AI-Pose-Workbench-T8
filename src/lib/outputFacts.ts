import {t} from '@/i18n'
import {seedanceModel,seedancePayload} from '@/services/seedanceModels'
import type {ApiConfig,GenerationHistoryItem as Photo,GenerationSnapshot} from '@/types/gallery'
import {historyImageHandle} from './historyMedia'
import {channelReferencePlan,projectReferenceRoles,renderReferencePrompt} from './referenceRoles'
import {independentReferences,type RequestReference} from './requestReferences'
import {safeWorkPrompt} from './workPack'

type Basis='unknown'|'draft'|'submission'
type Recording={basis:Basis; prompt?:string;size?:string;quality?:string;negative?:string;refs?:RequestReference[]}
type Difference={label:string;left:string;right:string}
type Payload=Record<string,unknown>
const text=(v:unknown)=>typeof v==='string'?v:undefined
const dimensions=(width:unknown,height:unknown)=>typeof width==='number'&&typeof height==='number'
  && [width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=100_000)?width+' × '+height:undefined

// Do not show raw provider error messages, source IDs, URLs, local filenames,
// workflows or arbitrary JSON. Redact the whole line before splitting a prompt
// into sentences, so a dotted host or credential cannot be revealed piecemeal.
export function factsText(value:unknown,connections:readonly string[]){
  if(typeof value!=='string'||value.length>4200)return t('已隐藏')
  const normal=value.normalize('NFKC').replace(/\r\n?|[\u2028\u2029]/g,'\n').trim()
  if(!normal)return '—'
  if(/[\\/@]|\b(?:sk|ghp|gho|ghs|ghu|pat|pk)[-_]\w{3,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|\.(?:png|jpg|jpeg|webp|gif|json|zip|exe|pt|safetensors)\b|[\w-]+\.(?:cn|com|org|net|app|io|ai)\b/i.test(normal)
      || safeWorkPrompt(normal,connections)!==normal)return t('已隐藏')
  return normal
}
const formatted=(value:unknown)=>typeof value==='string'&&/^(?:\d{1,5}(?:[x*]\d{1,5}|(?:\.\d)?(?::\d{1,5}(?:\.\d)?|[kK]))|auto)$/.test(value)
  ? (value==='auto'?t('自动'):value.replace(/[x*]/,' × ').toUpperCase()):undefined
const sizeText=(...values:unknown[])=>values.map(formatted).filter(Boolean).join(' · ')||undefined
const quality=(value:unknown)=>typeof value==='string'&&['auto','low','medium','high','xhigh','max'].includes(value)?value:undefined

function submittedDimensions(payload:Payload){
  const meta=payload.metadata as Payload|undefined
  return dimensions(payload.width??meta?.width,payload.height??meta?.height)??
    sizeText(payload.aspect_ratio??payload.size??meta?.ratio,payload.resolution??meta?.resolution)
}

function projection(item:Photo):Recording{
  const snapshot=item.snapshot
  const provider=item.provider
  if(!snapshot?.recipe||snapshot.settings?.activeProvider!==provider)return {basis:'unknown'}
  const {settings,models,recipe}=snapshot
  const config={...settings,providers:models} as ApiConfig
  const model=item.model
  const edge=recipe.editBranch
  if(edge?.target==='mask'){
    // The mask application uses its own inputs, not the normal pose/portrait slots.
    return {basis:'draft',prompt:snapshot.prompt,size:dimensions(edge.width,edge.height)}
  }
  if(provider==='comfyui')return comfy(snapshot,config)
  const refs=channelReferencePlan(config,recipe)
  const receipt=provider==='seedance'?snapshot.submittedSeedancePayload:provider==='pixai'?snapshot.submittedPixAiPayload:undefined
  const planned=renderReferencePrompt(config,recipe,snapshot.prompt,{refs})
  const prompt=text(receipt?.prompt)??(planned.problems.length?undefined:planned.text)
  const row:Recording={basis:receipt?'submission':'draft',prompt,refs}
  const sent=provider==='seedance'?receipt?.images:receipt?.contextImages
  if(sent!==undefined&&(!Array.isArray(sent)||sent.length!==refs.length))row.refs=undefined
  if(provider==='seedance'){
    const entry=seedanceModel(model)
    let payload:Payload|undefined=receipt
    if(!payload&&entry&&prompt&&settings.seedanceParams){
      payload=seedancePayload(entry,prompt,Array<string>(refs.length).fill('ref'),settings.seedanceParams[entry.value])
    }
    if(payload){
      row.size=entry?.family==='mai27'&&refs.length?t('沿用参考图尺寸'):submittedDimensions(payload)
      row.quality=quality(payload.quality)
      row.negative=text(payload.negative_prompt)??''
    }
  }else if(provider==='pixai'){
    const params=receipt??settings.pixaiParams
    row.size=sizeText(params?.aspectRatio,params?.size)
    if(receipt)row.negative=text(receipt.negativePrompt)??''
  }else if(provider==='gemini'){
    const g=settings.geminiParams
    if(g)row.size=sizeText(g.aspectRatio,g.endpointMode==='openai_chat'||model.includes('gemini-3')?g.imageSize:undefined)
  }else if(provider==='gpt'){
    const g=settings.gptParams
    if(g&&['images_edits_json','images_edits','responses'].includes(g.endpointMode)){
      row.size=formatted(g.size)
      row.quality=quality(g.quality)
    }
  }else if(provider==='qwen'){
    row.size=formatted(settings.qwenParams?.size)
    row.negative=settings.qwenParams?.negativePrompt?.trim()
  }else if(provider==='doubao')row.size=formatted(settings.doubaoParams?.size)
  return row
}

// Only an explicit encoder input order is comparable for a workflow. Never
// assume that every available asset was used or dump a graph for the user.
function comfy(s:GenerationSnapshot,config:ApiConfig):Recording{
  const basis=s.submittedWorkflowJson?'submission':'draft'
  const c=config.comfyuiParams
  if(!c)return {basis:'unknown'}
  if(c.inputMode==='t2i')return {basis,refs:[],prompt:s.prompt}
  const roles=projectReferenceRoles(config,s.recipe,{workflowJson:s.submittedWorkflowJson})
  const slots=independentReferences(s.recipe).flatMap(ref=>{
    if(ref.kind==='extra')return []
    const index=roles[ref.kind]?.index
    return index?[{index,ref}]:[]
  }).sort((a,b)=>a.index-b.index)
  const refs=slots.length&&slots.every((r,i)=>r.index===i+1)?slots.map(r=>r.ref):undefined
  const prompt=renderReferencePrompt(config,s.recipe,s.prompt,{workflowJson:s.submittedWorkflowJson})
  return {basis,refs,prompt:prompt.problems.length?undefined:prompt.text}
}
function read(item:Photo):Recording{
  try{return projection(item)}catch{return {basis:'unknown'}}
}

function changes(a:string,b:string,connections:readonly string[]){
  const hidden=t('已隐藏')
  const left=factsText(a,connections),right=factsText(b,connections)
  if(left===hidden||right===hidden)return [hidden,hidden] as const
  const sentences=(raw:string)=>raw.split(/(?<=[。！？!?；;\n])|(?<=\.)\s+/u).map(x=>x.trim()).filter(Boolean)
  const x=sentences(left),y=sentences(right)
  // A small bounded LCS avoids reprinting all common sentences after an insertion.
  if(x.length>120||y.length>120)return [hidden,hidden] as const
  const dp=Array.from({length:x.length+1},()=>new Uint16Array(y.length+1))
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)
    dp[i][j]=x[i]===y[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1])
  const minus:string[]=[],plus:string[]=[]
  let i=0,j=0
  while(i<x.length||j<y.length){
    if(x[i]===y[j]){i++;j++}
    else if(j===y.length||i<x.length&&dp[i+1][j]>=dp[i][j+1])minus.push(x[i++])
    else plus.push(y[j++])
  }
  return [minus.join(' ')||'—',plus.join(' ')||'—'] as const
}

function sameRef(a:RequestReference,b:RequestReference){
  if(a.kind==='sheet'||b.kind==='sheet')return a.kind===b.kind
  return a.kind===b.kind&&a.id===b.id&&historyImageHandle(a.source)===historyImageHandle(b.source)&&
    a.variants.join('\0')===b.variants.join('\0')
}
function describe(ref:RequestReference|undefined,connections:readonly string[]){
  if(!ref)return '—'
  if(ref.kind==='sheet')return t('合成拼图')
  const name=factsText(ref.name,connections)
  const variants=ref.variants.map(v=>factsText(v,connections)).map(v=>t(v))
  return [t(ref.label),name,...variants].filter(v=>v&&v!=='—').join(' · ')
}

export function outputFacts(a:Photo,b:Photo,connections:readonly string[]=[]) {
  const left=read(a),right=read(b)
  const rows:Difference[]=[]
  const add=(label:string,x?:string,y?:string)=>{
    if(x!==undefined&&y!==undefined&&x!==y)rows.push({label,left:x,right:y})
  }
  const sameChannel=a.provider===b.provider
  if(!sameChannel)add(t('渠道'),factsText(a.provider,connections),factsText(b.provider,connections))
  add(t('模型'),factsText(a.model,connections),factsText(b.model,connections))
  add(t('比例与尺寸'),left.size,right.size)
  if(sameChannel)add(t('质量'),left.quality,right.quality)
  const refsA=left.refs,refsB=right.refs
  if(refsA&&refsB){
    for(let i=0;i<Math.max(refsA.length,refsB.length);i++){
      const x=refsA[i],y=refsB[i]
      if(x&&y&&sameRef(x,y))continue
      const lhs=describe(x,connections),rhs=describe(y,connections)
      rows.push({label:t('参考图')+' '+(i+1),left:lhs,right:lhs===rhs?rhs+' · '+t('素材已换'):rhs})
    }
  }
  for(const [label,x,y] of [[t('提示词'),left.prompt,right.prompt],[t('负向提示词'),left.negative,right.negative]] as const){
    if(x!==undefined&&y!==undefined&&x!==y){
      const [l,r]=changes(x,y,connections)
      rows.push({label,left:l,right:r})
    }
  }
  return {left:left.basis,right:right.basis,rows,unknown:left.basis==='unknown'||right.basis==='unknown',
    incomplete:!refsA||!refsB||left.prompt===undefined||right.prompt===undefined}
}
