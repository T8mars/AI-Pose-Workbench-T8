import type { RecipeState } from '@/types/gallery'
import { localIdentity } from './localIdentity'
import { combinationKey, materialKey, seedValid, seedHint, assignPhoto, composePlan, planLimit, itemKey, lineKey, photoSlots, type Locks, type PhotoPools, type PhotoRow, type Strategy } from './photoPlan'
import type { Filters, Lens } from './photoPools'
import { normalizeArt, type PhotoArt } from './photoArt'
import { idbRead, idbUpdate } from './idbStorage'

export type PhotoSettings={
  filters:Filters; lens:Lens; art:PhotoArt; rounds:number; copies:number; seed:number; mode:Strategy
  start:'current'|'pool'|'new'; serial:boolean; repeat:boolean; rebuild?:boolean; groupSeed?:number; requirePortrait?:boolean
}
export type Series={
  id:string; planId?:string; name:string; date:number; base:string; settings:PhotoSettings; locks:Locks
  rows:{seed?:number; keys:string[]; pinned:boolean; note:string; selected:boolean; queued:boolean}[]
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
  return JSON.stringify(parts)
}
export function buildSeries(base:RecipeState,pools:PhotoPools,opts:PhotoSettings,locks:Locks):PhotoRow[]{
  const {rounds,mode,seed,start}=opts
  if(!seedValid(seed))throw Error(seedHint)
  if(!Number.isInteger(rounds)||rounds<1||rounds>100)throw Error('轮数需为 1–100 的整数')
  if(start==='current' && photoSlots.some(k=>!locks[k]&&!base[k]))throw Error('当前配方缺少要换样的参考，请改为“从候选开始”')
  if(!opts.repeat){
    const cap=planLimit(base,pools,mode,start,locks)
    if(rounds>cap)throw Error((mode==='distinct'?'单项不重复：':'')+'当前条件最多可排 '+cap+' 轮，请减少轮数、扩大范围或调整去重方式。')
  }
  const recipes=opts.repeat?Array.from({length:rounds},()=>({...base})):composePlan(base,pools,rounds,seed,mode,start==='current',start==='new')
  return recipes.map((recipe,i)=>({recipe,note:'',queued:false,pinned:!opts.repeat && i===0 && start==='current',selected:true}))
}
const strings=(list:unknown)=>Array.isArray(list)&&list.every(value=>typeof value==='string')
/** The shelf may contain partial records from previous sessions. Do not execute an unchecked plan. */
export function validSeries(value:unknown):value is Series {
  const s=value as Series
  if(!s||s.planId!==undefined&&(typeof s.planId!=='string'||!/^[\w-]{1,100}$/.test(s.planId)||s.planId in Object.prototype)||typeof s.id!=='string'||!s.id.trim()||typeof s.name!=='string'||!s.name.trim()||typeof s.base!=='string'||
    !Number.isFinite(s.date)||!Number.isFinite(new Date(s.date).getTime())||!s.locks||!s.settings||!Array.isArray(s.rows)||s.rows.length>100)return false
  const o=s.settings
  if(!Number.isInteger(o.rounds)||o.rounds<1||o.rounds>100||![1,2,4,8].includes(o.copies)||
    (s.rows.length>0&&s.rows.length!==o.rounds)||!seedValid(o.seed)||o.groupSeed!==undefined&&!seedValid(o.groupSeed)||
    !['spread','distinct','ordered','shuffle'].includes(o.mode)||!['pool','new','current'].includes(o.start)||
    typeof o.serial!=='boolean'||[o.requirePortrait,o.rebuild].some(v=>v!==undefined&&typeof v!=='boolean')||o.repeat!==photoSlots.every(k=>s.locks[k])||
    !o.lens||!['正面','斜侧','侧面','俯视','仰视','*'].includes(o.lens.angle)||![o.lens.depth,o.lens.full,o.lens.real].every(v=>typeof v==='boolean'))return false
  if(!photoSlots.every(k=>{
    const f=o.filters?.[k]
    return typeof s.locks[k]==='boolean'&&f&&['chosen','starred','similar','library','custom'].includes(f.scope)&&
      typeof f.keyword==='string'&&strings(f.chosen)&&strings(f.categories)
  }))return false
  return s.rows.every(r=>r&&strings(r.keys)&&r.keys.length===3&&typeof r.note==='string'&&r.note.length<=640&&
    (r.seed===undefined||seedValid(r.seed))&&[r.selected,r.queued,r.pinned].every(v=>typeof v==='boolean'))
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
export async function saveSeries(name:string,base:RecipeState,settings:PhotoSettings,locks:Locks,rows:PhotoRow[],planId?:string){
  if(!name.trim())throw Error('请填写系列名称')
  const entry:Series={...(rows.length&&planId?{planId}:{}),name:name.trim().slice(0,48),id:crypto.randomUUID(),date:Date.now(),base:baseKey(base),locks,
    settings:{...settings,art:normalizeArt(settings.art)},
    rows:rows.map(r=>({seed:r.seed,keys:photoSlots.map(k=>itemKey(r.recipe[k])),pinned:r.pinned,note:r.note,selected:r.selected,queued:r.queued}))}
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
export function resolveSeries(s:Series,base:RecipeState,pools:PhotoPools){
  if(!validSeries(s))throw Error("系列卡损坏，未载入。")
  if(s.base!==baseKey(base))throw Error('参考已更改。请先恢复对应的合成台草稿，或只载入本系列的设置。')
  const maps=photoSlots.map(k=>new Map(pools[k].map(x=>[itemKey(x),x])))
  const pairs=new Set<string>(),used=photoSlots.map(()=>new Set<string>())
  const {repeat,start,mode}=s.settings
  if(start==='new')pairs.add(combinationKey(base))
  return s.rows.map((r,index)=>{
    const first=!repeat&&start==='current'&&index===0
    let recipe=base
    for(const [i,k] of photoSlots.entries()){
      const fixed=s.locks[k]||repeat||first
      const ref=fixed?(r.keys[i]===itemKey(base[k])?base[k]:undefined):maps[i].get(r.keys[i])
      if(ref===undefined||(!s.locks[k]&&!ref))throw Error('参考已删除、不可见或不在当前范围；请重新规划')
      recipe=assignPhoto(recipe,k,ref)
    }
    if(!repeat){
      const pair=combinationKey(recipe)
      if(pairs.has(pair)||mode==='distinct'&&photoSlots.some((k,i)=>!s.locks[k]&&used[i].has(materialKey(recipe[k])))){
        throw Error('旧计划包含重复或已排除的搭配，请仅使用设置并重新预览。')
      }
      pairs.add(pair)
      if(mode==='distinct')photoSlots.forEach((k,i)=>used[i].add(materialKey(recipe[k])))
    }
    return {recipe,seed:r.seed,pinned:r.pinned||first,selected:r.selected&&!r.queued,note:r.note,queued:r.queued}
  })
}
