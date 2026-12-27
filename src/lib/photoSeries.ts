import { validShot, validTrialSource, type TrialSource, type Shot } from './photoShots'
import type { RecipeState } from '@/types/gallery'
import { validDecision, type Decision } from './directionWarnings'
import { localIdentity } from './localIdentity'
import { randomGenerator,actionKey,combinationKey, materialKey, seedValid, seedHint, assignPhoto, composePlan, planLimit, itemKey, lineKey, photoSlots, type Locks, type PhotoPools, type PhotoRow, type PhotoSlot, type Strategy } from './photoPlan'
import type { Filters, Lens } from './photoPools'
import { normalizeArt, trialIssue, type PhotoArt } from './photoArt'
import { idbRead, idbUpdate } from './idbStorage'

export type PhotoSettings={
  trial?:TrialSource; uniqueActions?:boolean; filters:Filters; lens:Lens; art:PhotoArt; rounds:number; copies:number; seed:number; mode:Strategy
  start:'current'|'pool'|'new'; serial:boolean; repeat:boolean; rebuild?:boolean; groupSeed?:number; requirePortrait?:boolean
}
/** A revision pointer, not a second copy of the draft. A restored personal
 * archive can reuse revision/id/date, so also match an exact local digest. */
export type DraftLink={id:string; revision:number; updatedAt:number; digest:string}
export function validLink(row:DraftLink) {
  return !!row&&Object.keys(row).length===4&&typeof row.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(row.id)&&
    Number.isSafeInteger(row.revision)&&row.revision>0&&Number.isSafeInteger(row.updatedAt)&&row.updatedAt>0&&
    typeof row.digest==='string'&&/^[a-f0-9]{64}$/.test(row.digest)
}
export type Series={
  id:string; planId?:string; draft?:DraftLink; name:string; date:number; base:string; settings:PhotoSettings; locks:Locks
  rows:{shot?:Shot; camera?:true; decision?:Decision;seed?:number; keys:string[]; pinned:boolean; note:string; selected:boolean; queued:boolean}[]
}
const storage='t8_photo_series_1'
export function baseKey(base:RecipeState){
  const extras=base.extraImages??[]
  const branch=base.editBranch
  const workflow=Object.entries(base.workflowImages??{}).sort(([a],[b])=>a<b?-1:a>b?1:0)
  const angles=base.characterAngles
  const parts:unknown[]=[lineKey(base),extras.map(x=>x.id),branch?.parentId]
  // Keep basic v2.4.x cards compatible. Bind advanced slots without storing their images,
  // notes, workflow JSON, file paths or endpoints in the series shelf.
  if(extras.some(x=>x.role)||workflow.length||angles?.views.length||branch){
    parts.push({
      roles:extras.map(x=>x.role??null),
      workflow:workflow.length?[localIdentity(base.workflowImagesIdentity??''),workflow.map(([node,x])=>[localIdentity(node),x.id,x.role??null])]:null,
      angles:angles?.views.length?[angles.portraitId,angles.views.map(v=>[v.kind,v.enabled!==false,localIdentity(v.png)])]:null,
      branch:branch?[branch.target,localIdentity(branch.referenceId),branch.target==='mask'?localIdentity(branch.maskPng):
        branch.target==='workflow'?localIdentity(JSON.stringify([branch.workflowId,branch.nodeId])):null]:null
    })
  }
  if(extras.some(x=>x.purpose))parts.push({purposes:extras.map(x=>x.purpose??null)})
  return JSON.stringify(parts)
}
/** One camera per action is opt-in. Sample only after search, visibility,
 * camera and scope filters. Exact cards still store and restore the view ID. */
export function actionPool(base:RecipeState,pools:PhotoPools,opts:PhotoSettings){
  if(!opts.uniqueActions)return {pools,conflict:false}
  const groups=new Map<string,PhotoPools['pose']>()
  const manual=opts.filters.pose.scope==='chosen'
  const exclude=opts.start==='pool'?null:actionKey(base.pose)
  let conflict=false
  for(const entry of pools.pose){
    if(!entry)continue
    const id=actionKey(entry)
    if(id===exclude){if(manual)conflict=true;continue}
    const views=groups.get(id)
    if(views){if(manual)conflict=true;views.push(entry)}
    else groups.set(id,[entry])
  }
  const rng=randomGenerator(opts.seed^0x781adc1)
  const pose=Array.from(groups.values(),views=>views[Math.floor(rng()*views.length)])
  return {pools:{...pools,pose},conflict}
}

export function seriesLimit(base:RecipeState,pools:PhotoPools,opts:PhotoSettings,locks:Locks){
  const projected=actionPool(base,pools,opts)
  const limit=planLimit(base,projected.pools,opts.mode,opts.start,locks)
  return opts.uniqueActions?Math.min(limit,projected.pools.pose.length+Number(opts.start==='current')):limit
}

export function buildSeries(base:RecipeState,pools:PhotoPools,opts:PhotoSettings,locks:Locks):PhotoRow[]{
  const {rounds,mode,seed,start}=opts
  if(opts.art?.grid){
    const issue=trialIssue(opts.art)
    if(issue)throw Error(issue)
    if(rounds!==4||!opts.repeat||!photoSlots.every(k=>locks[k]))throw Error('四格试拍需要固定当前参考，预览 4 轮。')
  }
  if(base.portrait?.settingCard&&(!locks.portrait||!locks.costume||base.costume||base.extraImages?.length||base.editBranch||base.characterAngles||Object.keys(base.workflowImages??{}).length)){
    throw Error('角色设定仅允许固定设定卡、切换姿势。')
  }
  if(!seedValid(seed))throw Error(seedHint)
  if(!Number.isInteger(rounds)||rounds<1||rounds>100)throw Error('轮数需为 1–100 的整数')
  if(start==='current' && photoSlots.some(k=>!locks[k]&&!base[k]))throw Error('当前配方缺少要换样的参考，请改为“从候选开始”')
  if(opts.uniqueActions){
    if(locks.pose||opts.repeat)throw Error('请先解锁姿势，再使用动作去重。')
    if(actionPool(base,pools,opts).conflict)throw Error('指定清单中有重复动作或与首轮重复。请调整清单或关闭动作去重。')
  }
  if(!opts.repeat){
    const cap=seriesLimit(base,pools,opts,locks)
    if(rounds>cap)throw Error((mode==='distinct'?'单项不重复：':'')+'当前条件最多可排 '+cap+' 轮，请减少轮数、扩大范围或调整去重方式。')
  }
  if(opts.uniqueActions)pools=actionPool(base,pools,opts).pools
  const recipes=opts.repeat?Array.from({length:rounds},()=>({...base})):composePlan(base,pools,rounds,seed,mode,start==='current',start==='new')
  // Tuple shuffling can otherwise revisit a pose with another outfit.
  if(opts.uniqueActions&&mode==='shuffle'){
    const draws=[...pools.pose],rng=randomGenerator(seed^0xa134ce0)
    for(let i=Number(start==='current');i<recipes.length;i++){
      const j=Math.floor(rng()*draws.length)
      recipes[i]=assignPhoto(recipes[i],'pose',draws[j])
      draws[j]=draws[draws.length-1]
      draws.pop()
    }
  }
  if(opts.uniqueActions&&new Set(recipes.map(r=>actionKey(r.pose))).size!==rounds)throw Error('没有足够的不同动作，请调整候选范围。')
  return recipes.map((recipe,i)=>({recipe,note:opts.trial?.note??'',queued:false,pinned:!opts.repeat && i===0 && start==='current',selected:true}))
}
const strings=(list:unknown)=>Array.isArray(list)&&list.every(value=>typeof value==='string')
/** The shelf may contain partial records from previous sessions. Do not execute an unchecked plan. */
export function validSeries(value:unknown):value is Series {
  const s=value as Series
  if(!s||s.planId!==undefined&&(typeof s.planId!=='string'||!/^[\w-]{1,100}$/.test(s.planId)||s.planId in Object.prototype)||typeof s.id!=='string'||!s.id.trim()||typeof s.name!=='string'||!s.name.trim()||typeof s.base!=='string'||
    !Number.isFinite(s.date)||!Number.isFinite(new Date(s.date).getTime())||!s.locks||!s.settings||!Array.isArray(s.rows)||s.rows.length>100)return false
  if(s.draft!==undefined&&!validLink(s.draft))return false
  const o=s.settings
  if(!Number.isInteger(o.rounds)||o.rounds<1||o.rounds>100||![1,2,4,8].includes(o.copies)||
    (s.rows.length>0&&s.rows.length!==o.rounds)||!seedValid(o.seed)||o.groupSeed!==undefined&&!seedValid(o.groupSeed)||
    !['spread','distinct','ordered','shuffle'].includes(o.mode)||!['pool','new','current'].includes(o.start)||
    typeof o.serial!=='boolean'||[o.requirePortrait,o.rebuild,o.uniqueActions].some(v=>v!==undefined&&typeof v!=='boolean')||o.repeat!==photoSlots.every(k=>s.locks[k])||
    o.uniqueActions&&s.locks.pose||!o.lens||!['正面','斜侧','侧面','俯视','仰视','*'].includes(o.lens.angle)||![o.lens.depth,o.lens.full,o.lens.real].every(v=>typeof v==='boolean'))return false
  if(o.trial!==undefined&&(!o.art?.grid||!validTrialSource(o.trial)))return false
  if(o.art?.grid&&(!o.repeat||o.rounds!==4||trialIssue(normalizeArt(o.art))))return false
  if(!photoSlots.every(k=>{
    const f=o.filters?.[k]
    return typeof s.locks[k]==='boolean'&&f&&['chosen','starred','similar','library','custom'].includes(f.scope)&&
      typeof f.keyword==='string'&&strings(f.chosen)&&strings(f.categories)
  }))return false
  // A take selects the original script position, including its sampled fields.
  // Reordering should never clone a shot or silently drop another.
  if(new Set(s.rows.map((row,i)=>row?.shot?.take??i)).size!==s.rows.length)return false
  return s.rows.every(r=>r&&strings(r.keys)&&r.keys.length===3&&typeof r.note==='string'&&r.note.length<=640&&
    validShot(r.shot,o.rounds)&&(!o.art?.grid||!r.shot)&&
    (r.camera===undefined||r.camera===true&&!s.locks.pose&&o.mode!=='ordered')&&validDecision(r.decision)&&(r.seed===undefined||seedValid(r.seed))&&[r.selected,r.queued,r.pinned].every(v=>typeof v==='boolean'))
}
export function visibleSeries(raw:unknown){
  if(!Array.isArray(raw))return []
  const cards=raw.filter(validSeries)
  const ids=new Map<string,number>()
  for(const c of cards)ids.set(c.id,(ids.get(c.id)??0)+1)
  return cards.filter(c=>ids.get(c.id)===1)
}
export function currentSeries(cards:Series[],target:Series){
  const actual=cards.find(c=>c.id===target.id)
  if(!actual||actual.date!==target.date||JSON.stringify(actual)!==JSON.stringify(target)){
    throw Error('系列卡已更改或在其他窗口被删除，请重新选择。')
  }
  return actual
}
export async function readSeries(){
  const list=await idbRead<Series[]>(storage)
  if(list!=null&&!Array.isArray(list))throw Error('系列卡存储格式异常，已保留原数据。')
  return visibleSeries(list)
}
export async function saveSeries(name:string,base:RecipeState,settings:PhotoSettings,locks:Locks,rows:PhotoRow[],planId?:string,draft?:DraftLink){
  if(!name.trim())throw Error('请填写系列名称')
  const entry:Series={...(draft?{draft}:{}),...(rows.length&&planId?{planId}:{}),name:name.trim().slice(0,48),id:crypto.randomUUID(),date:Date.now(),base:baseKey(base),locks,
    settings:{...settings,art:normalizeArt(settings.art)},
    rows:rows.map(r=>({...(r.camera?{camera:true as const}:{}),...(r.shot?{shot:r.shot}:{}),...(r.decision?{decision:r.decision}:{}),seed:r.seed,keys:rowKeys(r),pinned:r.pinned,note:r.note,selected:r.selected,queued:r.queued}))}
  if(/(?:https?:\/\/|data:image|sk-[a-z0-9_-]{14,}|(?:token|api[_-]?key|password)\s*[:=])/i.test(JSON.stringify(entry)))throw Error('系列卡不保存地址、图片数据或凭据，请检查文本')
  if(!validSeries(entry))throw Error("轮数或计划不完整，请检查参数后重新预览。")
  return idbUpdate<Series[]>(storage,list=>{
    if(visibleSeries(list).length>=24)throw Error('最多保存 24 个系列，请先删除旧系列')
    if(list!=null&&!Array.isArray(list))throw Error('系列卡存储格式异常，已保留原数据。')
    return [entry,...list||[]]
  }).then(visibleSeries)
}
export function withoutSeries(list:Series[]|undefined,target:Series){
  const actual=currentSeries(visibleSeries(list),target)
  return (list??[]).filter(r=>r!==actual)
}
export async function removeSeries(target:Series){
  return idbUpdate<Series[]>(storage,list=>withoutSeries(list,target)).then(visibleSeries)
}
export function rowKeys(row:PhotoRow){
  return photoSlots.map((k,i)=>row.missing?.includes(k)&&row.originalKeys?row.originalKeys[i]:itemKey(row.recipe[k]))
}

export function resolveSeries(s:Series,base:RecipeState,pools:PhotoPools,options:{allowGaps?:boolean;views?:PhotoPools['pose'];trialBase?:RecipeState}={}):PhotoRow[]{
  if(!validSeries(s))throw Error("系列卡损坏，未载入。")
  if(s.base!==baseKey(base))throw Error('参考已更改。请先恢复对应的合成台草稿，或只载入本系列的设置。')
  const views=new Map(options.views?.map(p=>[itemKey(p),p]))
  if(s.settings.trial){
    if(!options.trialBase||photoSlots.some((k,i)=>itemKey(options.trialBase![k])!==s.settings.trial!.keys[i]))
      throw Error('本轮试拍参考已不可用，请重新选取。')
    base=options.trialBase
  }
  const maps=photoSlots.map(k=>new Map(pools[k].map(x=>[itemKey(x),x])))
  const pairs=new Set<string>(),used=photoSlots.map(()=>new Set<string>())
  const {repeat,start,mode,uniqueActions}=s.settings
  const actions=new Set<string>()
  if(uniqueActions&&start==='new')actions.add(actionKey(base.pose))
  if(start==='new')pairs.add(combinationKey(base))
  return s.rows.map((r,index)=>{
    const first=!repeat&&start==='current'&&index===0
    const missing:PhotoSlot[]=[]
    let recipe=base
    for(const [i,k] of photoSlots.entries()){
      const fixed=s.locks[k]||repeat||first
      const ref=fixed?(r.keys[i]===itemKey(base[k])?base[k]:undefined):k==='pose'&&r.camera?views.get(r.keys[i]):maps[i].get(r.keys[i])
      if(ref===undefined||(!s.locks[k]&&!ref)){
        if(fixed||!options.allowGaps)throw Error('参考已删除、不可见或不在当前范围；请重新规划')
        missing.push(k)
        recipe=assignPhoto(recipe,k,null)
        continue
      }
      recipe=assignPhoto(recipe,k,ref)
    }
    if(!repeat){
      const pair=combinationKey(recipe)
      const poseKey=recipe.pose? actionKey(recipe.pose):null
      if((!missing.length&&pairs.has(pair))||uniqueActions&&poseKey&&actions.has(poseKey)||
        mode==='distinct'&&photoSlots.some((k,i)=>!s.locks[k]&&!missing.includes(k)&&used[i].has(materialKey(recipe[k])))){
        throw Error('旧计划包含重复或已排除的搭配，请仅使用设置并重新预览。')
      }
      if(!missing.length)pairs.add(pair)
      if(uniqueActions&&poseKey)actions.add(poseKey)
      if(mode==='distinct')photoSlots.forEach((k,i)=>{if(!missing.includes(k))used[i].add(materialKey(recipe[k]))})
    }
    return {recipe,...(r.camera?{camera:true as const}:{}),...(r.shot?{shot:r.shot}:{}),...(r.decision?{decision:r.decision}:{}),...(missing.length?{missing,originalKeys:r.keys}:{}),seed:r.seed,pinned:r.pinned||first,selected:!missing.length&&r.selected&&!r.queued,note:r.note,queued:r.queued}
  })
}
