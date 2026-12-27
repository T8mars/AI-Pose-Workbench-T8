import { validDepthPath } from './recipeImages'
import type { RecipeState } from '@/types/gallery'
import { actionKey, assignPhoto, combinationKey, materialKey, photoSlots, type PhotoItem, type PhotoRow, type PhotoSlot, type Locks } from './photoPlan'
import { refId } from './photoPools'
import type { PhotoSettings } from './photoSeries'

/** Work on the original positions; never pack, reseed or assign a new shoot ID.
 * Only explicit choices are allowed to extend a hand-picked list. */
export function fillSeriesGap(rows:PhotoRow[],i:number,k:PhotoSlot,entry:PhotoItem,allowed:readonly (PhotoItem|null)[],opts:PhotoSettings,base:RecipeState){
  const row=rows[i]
  if(!row?.missing?.includes(k)||row.queued||!allowed.includes(entry)||opts.repeat||(opts.start==='current'&&!i))
    throw Error('本轮已入队、方案已更改或素材不可用，请重新载入系列卡。')
  if(k==='pose'&&'体系' in entry&&!validDepthPath(entry))throw Error('深度图不可用，请换一个机位或素材。')
  const recipe=assignPhoto(row.recipe,k,entry)
  const rest=row.missing.filter(slot=>slot!==k)
  const pair=combinationKey(recipe)
  const conflict=opts.start==='new'&&((!rest.length&&pair===combinationKey(base))||
    (opts.uniqueActions&&k==='pose'&&actionKey(recipe.pose)===actionKey(base.pose)))
  if(conflict||rows.some((r,j)=>j!==i&&(
    (!rest.length&&!r.missing?.length&&pair===combinationKey(r.recipe))||
    (opts.mode==='distinct'&&materialKey(entry)===materialKey(r.recipe[k]))||
    (opts.uniqueActions&&k==='pose'&&r.recipe.pose&&actionKey(recipe.pose)===actionKey(r.recipe.pose)))))
    throw Error('这张参考与首轮或已有轮次重复，请换一张。')
  const next=[...rows]
  next[i]={...row,recipe,selected:false,decision:undefined,...(k==='pose'?{camera:undefined}:{}),missing:rest.length?rest:undefined,originalKeys:rest.length?row.originalKeys:undefined}
  let settings=opts
  const filter=opts.filters[k]
  if(filter.scope==='chosen'){
    const chosen=[...filter.chosen]
    const original=row.originalKeys?.[photoSlots.indexOf(k)]
    let at=-1
    if(original&&original!=='-'){
      try{
        const [source,id]=JSON.parse(original)
        at=chosen.indexOf((source==='upload'?'custom':source==='fan'?'fan':'builtin')+':'+id)
      }catch{ /* Old keys may be opaque. Preserve them rather than guessing. */ }
    }
    if(at>=0)chosen.splice(at,1,refId(entry))
    else chosen.push(refId(entry))
    settings={...opts,filters:{...opts.filters,[k]:{...filter,chosen:[...new Set(chosen)]}}}
  }
  return {rows:next,settings}
}

export class OccupiedRound extends Error {
  readonly round: number
  constructor(round:number) {
    super('与第 '+round+' 轮重复，请换一张。不会自动交换。')
    this.round=round
  }
}

/** Editing a valid slot is not the same as filling a missing reference.
 * The pool is already narrowed by privacy, source, tags and camera. Only
 * explicit consent can supplement it with sibling views of the same pose. */
export function replaceSeriesCell(rows:PhotoRow[],i:number,k:PhotoSlot,entry:PhotoItem,
  pool:readonly (PhotoItem|null)[],opts:PhotoSettings,base:RecipeState,locks:Locks,
  siblings:readonly (PhotoItem|null)[]=[]){
  const row=rows[i]
  if(!row||row.queued||row.pinned||row.missing?.length||locks[k]||opts.repeat||opts.mode==='ordered'||
     opts.start==='current'&&!i||opts.art.grid||base.portrait?.settingCard&&k!=='pose')
    throw Error('此轮已固定、已入队或按清单配对，不能直接替换。')
  const camera=!pool.includes(entry)
  if(camera&&!(k==='pose'&&'体系' in entry&&row.recipe.pose&&siblings.includes(entry)&&
    actionKey(entry)===actionKey(row.recipe.pose)))throw Error('素材不在当前可选范围，请重新选择。')
  if(materialKey(row.recipe[k])===materialKey(entry))throw Error('已在使用这张参考。')
  if(k==='pose'&&'体系' in entry&&!validDepthPath(entry))throw Error('深度图不可用，请换一个机位或素材。')
  const recipe=assignPhoto(row.recipe,k,entry)
  if(opts.start==='new'&&(combinationKey(recipe)===combinationKey(base)||
    (opts.uniqueActions&&k==='pose'&&actionKey(recipe.pose)===actionKey(base.pose))))
    throw Error('已经排除合成台当前搭配或动作，请换一张。')
  const taken=rows.findIndex((other,j)=>j!==i&&(
    (!other.missing?.length&&combinationKey(recipe)===combinationKey(other.recipe))||
    (opts.mode==='distinct'&&materialKey(entry)===materialKey(other.recipe[k]))||
    (opts.uniqueActions&&k==='pose'&&other.recipe.pose&&actionKey(recipe.pose)===actionKey(other.recipe.pose))))
  if(taken!==-1)throw new OccupiedRound(taken+1)
  const next=rows.slice()
  next[i]={...row,recipe,selected:false,decision:undefined,...(k==='pose'?{camera:camera?true:undefined}:{})}
  return {rows:next,settings:opts}
}
