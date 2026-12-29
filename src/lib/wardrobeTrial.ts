import type { ApiConfig,CostumeItem,RecipeState } from '@/types/gallery'
import { directArt } from './photoArt'
import { itemKey,materialKey,assignPhoto,type PhotoRow,type Locks } from './photoPlan'
import type { PhotoSettings } from './photoSeries'
import { shotArt } from './photoShots'
import { shootSignature } from './shootProgress'
import { localIdentity } from './localIdentity'
import { replaceSeriesCell } from './seriesRepair'

export type FittingContext={
  rows:PhotoRow[];index:number;planId:string;opts:PhotoSettings;locks:Locks
  pool:(CostumeItem|null)[];base:RecipeState;config:ApiConfig;custom:string|null
}
export function canTryClothes(r:PhotoRow,index:number,opts:PhotoSettings,locks:Locks){
  return !!r&&!!r.recipe.costume&&!r.pinned&&!r.queued&&!r.missing?.length&&!locks.costume&&
    !opts.repeat&&!opts.art.grid&&opts.mode!=='ordered'&&!(opts.start==='current'&&index===0)&&!r.recipe.portrait?.settingCard
}
/** Exclude already occupied combinations before showing a candidate. Confirm
 * again via replaceSeriesCell at both review and commit. */
export function fittingOptions({rows,index,opts,base,pool}:Pick<FittingContext,'rows'|'index'|'opts'|'base'|'pool'>){
  const source=rows[index].recipe
  const samePair=(r:RecipeState)=>materialKey(r.portrait)===materialKey(source.portrait)&&materialKey(r.pose)===materialKey(source.pose)
  const occupied=new Set(rows.flatMap((r,i)=>i!==index&&(opts.mode==='distinct'||!r.missing?.length&&samePair(r.recipe))?[materialKey(r.recipe.costume)]:[]))
  if(opts.start==='new'&&samePair(base))occupied.add(materialKey(base.costume))
  return pool.filter((x):x is CostumeItem=>!!x&&!occupied.has(materialKey(x)))
}
export function fittingKey({planId,index,opts,rows,config,custom}:FittingContext){
  const row=rows[index]
  const sig=shootSignature(config,opts,custom,[row])
  return 'fit-'+localIdentity(JSON.stringify([planId,index,rows.length,sig.rows[0],sig.channel,sig.styling]))+'-'
}
export function applyWinner(context:FittingContext,source:string,outfit:CostumeItem){
  const {rows,index,pool,opts,base,locks}=context
  if(!canTryClothes(rows[index],index,opts,locks)||source!==fittingKey(context)||!pool.includes(outfit))
    throw Error('原镜头或服装已变化，未替换。')
  if(itemKey(rows[index].recipe.costume)===itemKey(outfit))return rows
  return replaceSeriesCell(rows,index,'costume',outfit,pool,opts,base,locks).rows
}
export function fittingRows(context:FittingContext,source:string,choices:CostumeItem[]){
  const {opts,rows,index,config,custom}=context
  if(choices.length<2||choices.length>4||new Set(choices.map(materialKey)).size!==choices.length)
    throw Error('请选择 2–4 套不同的服装。')
  return choices.map(outfit=>{
    // Same original position, series seed, camera, row directions and materials except clothing.
    applyWinner(context,source,outfit)
    const row=rows[index]
    const recipe=assignPhoto(row.recipe,'costume',outfit)
    const style=shotArt(opts.art,row.shot)
    const art=row.note.trim()?{...style,notes:[style.notes,row.note.trim()].filter(Boolean).join('\n')}:style
    const directed=directArt(art,recipe,config,opts.rebuild?null:custom,row.shot?.take??index,rows.length,
      row.seed??opts.seed,opts.groupSeed??opts.seed,undefined,{index,total:rows.length,ownLight:!!row.shot?.light})
    return {...row,recipe,decision:undefined,i:index,prompt:directed.prompt,manualHair:directed.manualHair}
  })
}
