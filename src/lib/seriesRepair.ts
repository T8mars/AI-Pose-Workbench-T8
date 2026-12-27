import type { RecipeState } from '@/types/gallery'
import { actionKey, assignPhoto, combinationKey, materialKey, photoSlots, type PhotoItem, type PhotoRow, type PhotoSlot } from './photoPlan'
import { refId } from './photoPools'
import type { PhotoSettings } from './photoSeries'

/** Work on the original positions; never pack, reseed or assign a new shoot ID.
 * Only explicit choices are allowed to extend a hand-picked list. */
export function fillSeriesGap(rows:PhotoRow[],i:number,k:PhotoSlot,entry:PhotoItem,allowed:readonly (PhotoItem|null)[],opts:PhotoSettings,base:RecipeState){
  const row=rows[i]
  if(!row?.missing?.includes(k)||row.queued||!allowed.includes(entry)||opts.repeat||(opts.start==='current'&&!i))
    throw Error('本轮已入队、方案已更改或素材不可用，请重新载入系列卡。')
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
  next[i]={...row,recipe,selected:false,missing:rest.length?rest:undefined,originalKeys:rest.length?row.originalKeys:undefined}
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
