import { isNsfwPose } from '@/api/gallery'
import type { RecipeState } from '@/types/gallery'
import { defaultArt,normalizeArt,resolveChoices } from './photoArt'
import { actionKey,itemKey } from './photoPlan'
import { defaultFilters,type Catalog } from './photoPools'
import { baseKey,validSeries,type Series } from './photoSeries'
import { shotFields,type Shot } from './photoShots'
import { skippedPose } from './poseSkips'
import { validDepthPath } from './recipeImages'

export function canReuseShots(c:Series){
  return c.rows.length>0&&c.locks.portrait&&c.locks.costume&&!c.locks.pose&&!c.settings.art?.grid&&!c.settings.trial
}
// This is not a draft restore. Only the new studio owns identity, clothing,
// attached references and settings. Bind the exact public view, not the action's first view.
export function reuseShots(card:Series,base:RecipeState,visible:Catalog['pose'],title:string):Series{
  if(!validSeries(card)||!canReuseShots(card))throw Error('请选择固定人像与服装、只换姿势的系列卡。')
  if(!base.portrait||!base.costume||base.portrait.settingCard)throw Error('请先在合成台选好新的人像和服装。')
  const o=card.settings
  const art=normalizeArt(o.art)
  const id=crypto.randomUUID()
  const depth=o.lens.depth
  const unique=new Map<string,boolean>()
  for(const p of visible){
    const key=itemKey({...p,useDepth:depth})
    unique.set(key,!unique.has(key))
  }
  const publicPoses=new Map(visible.flatMap(p=>{
    const pose={...p,useDepth:depth}
    const key=itemKey(pose)
    return p.source!=='upload'&&!isNsfwPose(p)&&!skippedPose(p)&&validDepthPath(pose)&&unique.get(key)?[[key,pose] as const]:[]
  }))
  const taken=new Set<string>()
  const rows=card.rows.map((r,i)=>{
    const pose=publicPoses.get(r.keys[2])
    const conflict=pose&&(o.uniqueActions?actionKey(pose):itemKey(pose))
    const key=pose&&conflict&&!taken.has(conflict)?itemKey(pose):'-'
    if(conflict)taken.add(conflict)
    const shot:Shot={}
    if(r.shot?.take!==undefined)shot.take=r.shot.take
    const {labels}=resolveChoices(art,r.seed??o.seed,o.groupSeed??o.seed,r.shot?.take??i,[])
    for(const k of shotFields){
      const value=r.shot?.[k]??(art.choices[k].mode!=='custom'?labels[k]:undefined)
      if(value)shot[k]=value
    }
    return {shot,keys:[itemKey(base.portrait),itemKey(base.costume),key],note:'',queued:false,pinned:false,selected:false}
  })
  if(rows.every(row=>row.keys[2]==='-'))throw Error('没有可沿用的公开姿势，请检查已跳过的视角或更换系列卡。')
  return {
    id,planId:id,name:title,date:Date.now(),base:baseKey(base),locks:{portrait:true,costume:true,pose:false},
    settings:{art:defaultArt(),filters:defaultFilters(),rounds:rows.length,seed:crypto.getRandomValues(new Uint32Array(1))[0],
      uniqueActions:o.uniqueActions,mode:'spread',repeat:false,start:'pool',serial:true,copies:1,rebuild:true,
      lens:{full:false,real:false,angle:'*',depth}},
    rows,
  }
}
