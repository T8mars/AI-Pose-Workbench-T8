import type { PoseItem, RecipeState } from '@/types/gallery'
import { ART_FIELDS, applyArtPreset, defaultArt, setArtChoice, type PhotoArt } from './photoArt'
import { assignPhoto, itemKey, photoSlots, type PhotoRow } from './photoPlan'
import { available, defaultFilters, type Catalog } from './photoPools'
import type { PhotoSettings } from './photoSeries'

export const shotFields=['framing','angle','expression','light'] as const
export type ShotField=typeof shotFields[number]
/** take is the original position in the shuffled fields and script, not a receipt number. */
export type Shot=Partial<Record<ShotField,string>> & {take?:number}

export function validShot(shot:Shot|undefined,count:number){
  if(shot===undefined)return true
  if(!shot||typeof shot!=='object'||Array.isArray(shot))return false
  return Object.keys(shot).every(k=>k==='take'
    ? Number.isInteger(shot.take)&&(shot.take??-1)>=0&&(shot.take??count)<count
    : shotFields.includes(k as ShotField)&&typeof shot[k as ShotField]==='string'&&
      Object.hasOwn(ART_FIELDS[k as ShotField].options,shot[k as ShotField]!))
}
export function shotArt(art:PhotoArt,shot?:Shot){
  if(!shot||art.grid)return art
  let result=art
  for(const key of shotFields){
    const v=shot[key]
    if(v)result=setArtChoice(result,key,'fixed',[v])
  }
  return result
}

export function editShot(rows:PhotoRow[],i:number,shot:Shot){
  const row=rows[i]
  if(!row||row.queued||row.pinned||row.missing?.length||!validShot(shot,rows.length))
    throw Error('请先解除钉选并检查未入队镜头。')
  const next=rows.slice()
  next[i]={...row,shot:Object.keys(shot).length?shot:undefined,selected:false,decision:undefined}
  return next
}

export function moveShot(rows:PhotoRow[],index:number,step:-1|1,opts:PhotoSettings){
  const other=index+step
  if(opts.art.grid||opts.mode==='ordered'||rows.some(r=>r.queued)||
    [index,other].some(i=>!rows[i]||rows[i].pinned||rows[i].missing?.length||(!i&&opts.start==='current'&&!opts.repeat)))
    throw Error('已有轮次入队、钉选或限定顺序，不能移动。')
  const bound=(i:number)=>({...rows[i],shot:{...rows[i].shot,take:rows[i].shot?.take??i}})
  const next=rows.slice()
  next[index]=bound(other)
  next[other]=bound(index)
  return next
}

export const chairShots=[
  {id:'P322',view:'正面',angle:'平视',framing:'全身',expression:'放松',note:'入场。远处一把简洁的深灰椅子，人物站在前景，脚尖留白。'},
  {id:'P349',view:'斜侧',angle:'斜侧',framing:'半身',expression:'沉思',note:'落座。保留深灰椅背与手腕接触的位置，视线看向画外。'},
  {id:'P379',view:'斜侧',angle:'斜侧',framing:'近景',expression:'浅笑',note:'细节。画面保留扶耳的手和完整手指，背景简洁。'},
  {id:'P323',view:'正面',angle:'平视',framing:'全身',expression:'坚定',note:'收尾。人物回到站姿，深灰椅子退到背景，保留手脚完整轮廓。'}
] as const

export function chairStoryboard(base:RecipeState,poses:PoseItem[],opts:PhotoSettings){
  if(!base.portrait)throw Error('请先选一张人像或角色设定卡，再使用四镜样板。')
  const art={...applyArtPreset(defaultArt(),'editorial'),series:true}
  const settings:PhotoSettings={filters:defaultFilters(),lens:{angle:'*',full:true,real:false,depth:opts.lens.depth},
    rounds:4,copies:1,seed:opts.seed,start:'pool',serial:opts.serial,mode:'distinct',art,
    repeat:false,uniqueActions:true,requirePortrait:true,rebuild:true}
  const rows=chairShots.map(({id,view,angle,framing,expression,note}):PhotoRow=>{
    const found=poses.filter(p=>p.source!=='upload'&&p.体系==='全身单人・标准系'&&p.姿势编号===id&&
      p.角度===view&&p.id==='t8_editorial_'+id+(view==='正面'?'_front':'_diag'))
    if(found.length!==1)throw Error('四镜样板所需动作不可用：'+id+' · '+view)
    return {recipe:assignPhoto(base,'pose',{...found[0],useDepth:opts.lens.depth}),shot:{angle,framing,expression},
      note,pinned:false,selected:true,queued:false}
  })
  return {settings,rows}
}

// This pointer contains no images. Re-resolve only from today's visible catalog
// and the current studio. Never silently substitute the studio for a missing row.
export type TrialSource={index:number; total:number; planId:string; keys:string[]; note:string}
export function validTrialSource(source:TrialSource){
  return !!source&&Number.isInteger(source.index)&&Number.isInteger(source.total)&&source.index>=0&&
    source.index<source.total&&source.total<=100&&typeof source.planId==='string'&&/^[\w-]{1,100}$/.test(source.planId)&&
    Array.isArray(source.keys)&&source.keys.length===3&&source.keys.every(k=>typeof k==='string')&&
    typeof source.note==='string'&&source.note.length<=640
}

export function resolveTrialBase(base:RecipeState,catalog:Catalog,opts:PhotoSettings):RecipeState|null{
  const source=opts.trial
  if(!source)return base
  if(!opts.art.grid||!validTrialSource(source))return null
  const items=available(catalog,{angle:'*',full:false,real:false,depth:opts.lens.depth})
  let next=base
  for(const [i,k] of photoSlots.entries()){
    const key=source.keys[i]
    if(key===itemKey(base[k]))continue
    if(base.portrait?.settingCard&&k!=='pose')return null
    const matches=items[k].filter(x=>itemKey(x)===key)
    if(matches.length!==1)return null
    next=assignPhoto(next,k,matches[0])
  }
  return next
}
