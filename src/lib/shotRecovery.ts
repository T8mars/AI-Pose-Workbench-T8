import type { RecipeState } from '@/types/gallery'
import { defaultArt,normalizeArt,ART_KEYS,type PhotoArt } from './photoArt'
import { localIdentity } from './localIdentity'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { itemKey,photoSlots,type PhotoRow,type Locks } from './photoPlan'
import { defaultFilters,refId,available,type Catalog } from './photoPools'
import { baseKey,rowKeys,validSeries,type PhotoSettings,type Series } from './photoSeries'
import { shotFields } from './photoShots'

export const recoveryKey='t8_director_last_sheet_v1'
export const recoveryLimit=128*1024
const identifier=/^#\d+-[a-f0-9]{1,8}-[a-f0-9]{1,8}$/
const token=(key:string)=>identifier.test(key)?key:'#'+localIdentity(key)
const planName='上次的写真'
export type Checkpoint={card:Series; omitted:boolean; filtered:boolean; restricted:boolean; style:string}
export type SheetState={rows:PhotoRow[];opts:PhotoSettings;locks:Locks;planId:string}
export function structuralArt(value:PhotoArt){
  const art=normalizeArt(value)
  const empty=defaultArt()
  let omitted=!!(art.notes||art.script)
  for(const k of ART_KEYS)if(art.choices[k].mode==='custom'){
    art.choices[k]=empty.choices[k]
    omitted=true
  }
  art.script='';art.notes=''
  return {art,omitted}
}
// Intentionally build every field. Never spread the draft, config, reference
// objects, notes, file paths, prompts, or arbitrary filter text into storage.
export function makeCheckpoint(base:string,{rows,opts:o,locks,planId}:SheetState,manual:boolean,style:string):Checkpoint{
  const {art,omitted:artText}=structuralArt(o.art)
  const omitted=manual||artText||rows.some(r=>!!(r.note||r.decision))
  const filters=defaultFilters()
  let filtered=false
  for(const k of photoSlots){
    const f=o.filters[k]
    filters[k].scope=f.scope
    if(f.scope==='chosen')filters[k].chosen=f.chosen.map(token)
    else if(!locks[k]&&(f.categories.length||f.keyword.trim())){
      // Never widen the redraw pool just because free text wasn't retained.
      filtered=true
      filters[k].scope='chosen'
      filters[k].chosen=[...new Set(rows.flatMap(r=>r.recipe[k]?[token(refId(r.recipe[k]))]:[]))]
    }
  }
  const settings:PhotoSettings={filters,art,lens:{angle:o.lens.angle,full:o.lens.full,real:o.lens.real,depth:o.lens.depth},
    start:o.start,mode:o.mode,serial:o.serial,repeat:o.repeat,rounds:o.rounds,seed:o.seed,groupSeed:o.groupSeed,
    copies:o.copies,uniqueActions:o.uniqueActions,rebuild:o.rebuild,requirePortrait:o.requirePortrait}
  const card:Series={base:token(base),planId,id:planId,name:planName,date:Date.now(),settings,
    locks:{portrait:locks.portrait,costume:locks.costume,pose:locks.pose},
    rows:rows.map(r=>({camera:r.camera||undefined,shot:r.shot?{...r.shot}:undefined,seed:r.seed,
      keys:rowKeys(r).map(token),pinned:r.pinned,note:'',selected:!omitted&&!r.queued&&!r.missing?.length&&r.selected,queued:r.queued}))}
  if(!validSeries(card)||!card.rows.length||o.art.grid||o.trial||!/^[0-9a-f-]{36}$/i.test(planId))throw Error('invalid shot checkpoint')
  return {card,omitted,filtered,restricted:rows.some(r=>recipeHasRestrictedReference(r.recipe)||r.recipe.costume?.source==='fan'),style:token(style)}
}
export function encodeCheckpoint(value:Checkpoint){
  const json=JSON.stringify(value)
  if(json.length>recoveryLimit)throw Error('shot checkpoint too large')
  return json
}
export function decodeCheckpoint(raw:string):Checkpoint{
  if(raw.length>recoveryLimit)throw Error('oversize')
  const entry=JSON.parse(raw) as Checkpoint
  if(!entry||!validSeries(entry.card))throw Error('invalid')
  const {card:c}=entry
  if(!c.rows.length||c.draft||!c.planId||!/^[0-9a-f-]{36}$/i.test(c.planId)||c.name!==planName||!identifier.test(c.base)||!identifier.test(entry.style)||
    ![entry.filtered,entry.restricted,entry.omitted].every(x=>typeof x==='boolean')||c.id!==c.planId||
    c.settings.art?.grid||c.settings.trial||structuralArt(c.settings.art).omitted||
    !c.rows.every(row=>!row.note&&!row.decision&&row.keys.every(key=>identifier.test(key)))||
    photoSlots.some(k=>{const f=c.settings.filters[k];return f.categories.length||f.keyword||!f.chosen.every(s=>identifier.test(s))}))
    throw Error('not a structural checkpoint')
  return entry
}
export const sameStyle=(point:Checkpoint,style:string)=>point.style===token(style)
export const sameBase=(point:Checkpoint,base:string)=>point.card.base===token(base)
export function recoverCard(point:Checkpoint,base:RecipeState,catalog:Catalog,safeMode:boolean,style:string):Series {
  const key=baseKey(base)
  if(!sameBase(point,key))throw Error('请先恢复上次的合成台参考。')
  if(safeMode&&point.restricted)throw Error('当前模式下不可恢复此表。')
  const c=point.card
  const {lens}=c.settings
  const all=available(catalog,{...lens,angle:'*'})
  const filters=defaultFilters()
  const keys=photoSlots.map(k=>{
    const refs=new Map<string,string>()
    const items=new Map<string,string>()
    function add(map:Map<string,string>,value:string){
      const id=token(value)
      if(map.has(id)&&map.get(id)!==value)throw Error('参考编号冲突，请重新选择。')
      map.set(id,value)
    }
    add(items,itemKey(base[k]))
    for(const x of all[k]){
      add(items,itemKey(x));add(refs,refId(x))
    }
    const f=c.settings.filters[k]
    filters[k].scope=f.scope
    filters[k].chosen=f.chosen.map(id=>refs.get(id)??id)
    return items
  })
  // Unavailable tokens stay unmatched. resolveSeries keeps the round as a gap.
  return {...c,name:planName,base:key,settings:{...c.settings,art:structuralArt(c.settings.art).art,filters},
    rows:c.rows.map(row=>({...row,keys:row.keys.map((id,i)=>keys[i].get(id)??id),
      selected:!point.omitted&&sameStyle(point,style)&&!row.queued&&row.selected}))}
}
export function differentShots(point:Checkpoint,card:Series){
  if((card.planId??card.id)!==point.card.planId||!card.rows.length)return []
  return point.card.rows.flatMap((r,i)=>{
    const other=card.rows[i]
    return !other||r.keys.some((key,j)=>key!==token(other.keys[j]))||
      [...shotFields,'take' as const].some(k=>r.shot?.[k]!==other.shot?.[k])||r.seed!==other.seed?[i+1]:[]
  })
}
