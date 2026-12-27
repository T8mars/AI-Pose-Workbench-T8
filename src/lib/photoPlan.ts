import type { RecipeState, CostumeItem, PoseItem, PortraitItem } from '@/types/gallery'

export const photoSlots = ['portrait','costume','pose'] as const
export type PhotoSlot = typeof photoSlots[number]
export type PhotoItem = PortraitItem | CostumeItem | PoseItem
export type PhotoPools = { [K in PhotoSlot]: RecipeState[K][] }
export type Strategy = 'spread' | 'shuffle' | 'distinct' | 'ordered'
export type Locks = Record<PhotoSlot,boolean>
export const noLocks: Locks = { portrait:false, costume:false, pose:false }

export function itemKey(x: PhotoItem | null) {
  return x ? JSON.stringify([x.source ?? '',x.id,'selectedView' in x ? x.selectedView : null,'体系' in x && !!x.useDepth]) : '-'
}
export const lineKey = (r:RecipeState) => JSON.stringify(photoSlots.map(k=>itemKey(r[k])))
// Keep exact rendering keys above for snapshot recovery. Planning compares the underlying
// asset: a depth toggle or a different view of the same garment isn't a new outfit or pose.
export function materialKey(x:PhotoItem|null) {
  return x ? JSON.stringify([x.source??('服装名称' in x?'gia':''),x.id]) : '-'
}
export const combinationKey=(r:RecipeState)=>JSON.stringify(photoSlots.map(k=>materialKey(r[k])))
export const photoTitle = (x:PhotoItem | null) => !x ? '未使用' : '标题' in x ? x.标题 :
  '服装名称' in x ? x.服装名称 : [x.姿势名称,x.角度].filter(Boolean).join(' · ')

export function pickPoses(poses:PoseItem[],angle:string,depth:boolean) {
  const map=new Map<string,PoseItem>()
  for(const p of poses){
    // Camera metadata only exists for the built-in catalog and posed 3D captures.
    // Ordinary uploads use placeholder labels; never infer a camera from those.
    const known=p.source!=='upload'||(!!p.pose3dSceneId&&['正面','俯视','仰视','侧面','斜侧'].includes(p.角度))
    if(known && angle!=='*' && p.角度 && p.角度!==angle) continue
    const key = p.source==='upload' || angle==='*' || !p.姿势编号 ? materialKey(p) : JSON.stringify([p.体系,p.姿势编号])
    if(!map.has(key)) map.set(key,{...p,useDepth:p.source!=='upload' && depth})
  }
  return [...map.values()]
}

/** A 3D scene identifies one pose in several cameras. Unlabelled uploads
 * keep their own identity. Never infer visual similarity from file names. */
export function actionKey(pose:PoseItem|null){
  if(pose?.source==='upload'&&pose.pose3dSceneId)return JSON.stringify(['scene',pose.pose3dSceneId])
  if(pose&&pose.source!=='upload'&&pose.姿势编号)return JSON.stringify(['action',pose.体系,pose.姿势编号])
  return materialKey(pose)
}

export const seedValid=(value:number)=>Number.isInteger(value)&&value>=0&&value<=0xffffffff
export const seedHint='排表种子需为 0–4294967295 的整数'
export function randomGenerator(seed:number){
  let s=seed>>>0
  return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296)
}
function order(size:number,rng:()=>number){
  const a=Array.from({length:size},(_,i)=>i)
  for(let i=size-1;i>0;i--){
    const j=Math.floor(rng()*(i+1))
    ;[a[i],a[j]]=[a[j],a[i]]
  }
  return a
}
function gcd(a:number,b:number):number{return b ? gcd(b,a%b) : a}

// Extend the permutation of the first k pools by pairing each old row
// with the next pool. Each lcm-sized orbit is disjoint after a one-step shift.
function spreadIndices(index:number,sizes:number[]):number[]{
  if(sizes.length===1)return [index%sizes[0]]
  const n=sizes.at(-1)!
  const prefix=sizes.slice(0,-1)
  const period=prefix.reduce((a,b)=>a*b,1)
  const orbit=period/gcd(period,n)*n
  return [...spreadIndices(index%period,prefix),(index+Math.floor(index/orbit))%n]
}
export function photoCapacity(pools:PhotoPools,mode:Strategy){
  const sizes=photoSlots.map(k=>pools[k].length)
  if(sizes.includes(0))return 0
  const moving=sizes.filter(n=>n>1)
  if(mode==='distinct')return moving.length ? Math.min(...moving) : 1
  if(mode==='ordered')return Math.max(...sizes)
  return sizes.reduce((a,b)=>a*b,1)
}
/** Capacity must use exactly the same first-row and exclusion rules as the preview. */
export function planLimit(base:RecipeState,pools:PhotoPools,mode:Strategy,start:'new'|'pool'|'current',locks:Locks){
  const current=start==='current'
  const sizes=photoSlots.map(k=>pools[k].length)
  const positions=photoSlots.map(k=>pools[k].findIndex(x=>materialKey(x)===materialKey(base[k])))
  let present=positions.every(i=>i>=0)
  const cap=photoCapacity(pools,mode)
  if(!cap)return current?1:0
  if(mode==='distinct'){
    const moving=photoSlots.filter(k=>!locks[k])
    if(!moving.length)return current||!present||start!=='new'?1:0
    const min=Math.min(...moving.map(k=>pools[k].length-(current&&positions[photoSlots.indexOf(k)]>=0?1:0)))
    // Two independent lists can be offset to avoid the original tuple without losing a round.
    const unavoidable=start==='new'&&present&&sizes.filter(n=>n>1).length<2&&moving.length===1
    if(start==='new'&&present&&sizes.every(n=>n===1))return 0
    return min+(current?1:0)-(unavoidable?1:0)
  }
  if(mode==='ordered'&&present){
    const i=positions[sizes.indexOf(cap)]
    present=positions.every((n,d)=>i%sizes[d]===n)
  }
  return cap+(current&&!present?1:0)-(start==='new'&&present?1:0)
}

export function assignPhoto(r:RecipeState,slot:PhotoSlot,x:PhotoItem|null):RecipeState{
  if(slot==='portrait' && itemKey(x)!==itemKey(r.portrait))return {...r,portrait:x as PortraitItem|null,characterAngles:undefined}
  return {...r,[slot]:x}
}
export function composePlan(base:RecipeState,pools:PhotoPools,count:number,seed:number,mode:Strategy,first:boolean,excludeBase=false):RecipeState[]{
  if(!seedValid(seed))throw Error(seedHint)
  if(!Number.isInteger(count)||count<1||count>100)throw Error('请设置 1–100 轮')
  if(first && count===1)return [{...base}]
  const cap=photoCapacity(pools,mode)
  if(!cap)throw Error('有一项没有符合条件的参考图，请调整范围')
  const rows:RecipeState[]=first?[{...base}]:[]
  const origin=combinationKey(base)
  const rng=randomGenerator(seed)
  const slots=photoSlots.slice().sort((a,b)=>pools[a].length-pools[b].length)
  const sizes=slots.map(k=>pools[k].length)
  const permutations=slots.map((k,i)=>{
    const list=order(sizes[i],rng)
    if(mode==='distinct' && first && sizes[i]>1){
      const idx=list.findIndex(j=>materialKey(pools[k][j])===materialKey(base[k]))
      if(idx>=0)list.splice(idx,1)
    }
    return list
  })
  if(mode==='spread'&&(first||excludeBase)){
    // Anchor the requested tuple at orbit index zero. Removing a random
    // interior row and prepending it instead could repeat an item at the seam.
    const indices=slots.map((k,d)=>permutations[d].findIndex(j=>materialKey(pools[k][j])===materialKey(base[k])))
    const inside=indices.every(i=>i>=0)
    for(const [d,i] of indices.entries()){
      const order=permutations[d]
      if(inside&&i>0)[order[0],order[i]]=[order[i],order[0]]
      else if(!inside&&first&&i===0&&order.length>1)[order[0],order[1]]=[order[1],order[0]]
    }
  }
  if(mode==='distinct'&&excludeBase){
    const originPositions=slots.map((k,i)=>permutations[i].findIndex(j=>materialKey(pools[k][j])===materialKey(base[k])))
    const moving=sizes.map((n,d)=>n>1?d:-1).filter(d=>d>=0)
    if(moving.length>1&&originPositions.every(n=>n>=0)){
      const at=originPositions[moving[0]]
      if(at<cap&&moving.every(d=>originPositions[d]===at)){
        const list=permutations[moving[0]], other=(at+1)%cap
        ;[list[at],list[other]]=[list[other],list[at]]
      }
    }
  }
  // Lazy sampling prevents the cartesian product of full libraries from occupying memory.
  const swaps=new Map<number,number>()
  for(let i=0;i<cap && rows.length<count;i++){
    let indices:number[]
    if(mode==='shuffle'){
      const j=i+Math.floor(rng()*(cap-i))
      let offset=swaps.get(j)??j
      swaps.set(j,swaps.get(i)??i)
      indices=sizes.map(n=>{const x=offset%n;offset=Math.floor(offset/n);return x})
    }else if(mode==='spread')indices=spreadIndices(i,sizes)
    else indices=sizes.map(n=>i%n)
    let line={...base}
    for(const [d,k] of slots.entries()){
      const n=indices[d]
      const idx=mode==='ordered'?n:permutations[d][n]
      if(idx===undefined)throw Error('候选不够逐项去重，请改为均匀穿插')
      line=assignPhoto(line,k,pools[k][idx])
    }
    if((first||excludeBase)&&combinationKey(line)===origin)continue
    rows.push(line)
  }
  if(rows.length!==count)throw Error('可用组合只有 '+rows.length+' 组，请减少轮数、扩大范围或允许同组多轮')
  return rows
}

export interface PhotoRow {
  /** The creative controls travel with the shot; receipt positions never move. */
  shot?:import('./photoShots').Shot
  camera?:true
  decision?:import('./directionWarnings').Decision; missing?:PhotoSlot[]; originalKeys?:string[]; submitted?:{manualHair?:boolean;prompt:string;preview:string;info:string;warnings:string[]}; seed?:number; recipe:RecipeState; pinned:boolean; selected:boolean; queued:boolean; note:string }
export function rerollCell(rows:PhotoRow[],i:number,k:PhotoSlot,options:(PhotoItem|null)[],seed:number,distinct=false,excluded?:RecipeState,uniqueActions=false){
  const row=rows[i]
  if(!row||row.pinned||row.queued||row.missing?.length)throw Error('这轮已锁定或已加入队列')
  const used=new Map(rows.map((r,j)=>[combinationKey(r.recipe),j]))
  const keyOf=(x:PhotoItem|null)=>uniqueActions&&k==='pose'?actionKey(x as PoseItem|null):materialKey(x)
  const unique=distinct||uniqueActions&&k==='pose'
  const seen=new Set(rows.map(r=>keyOf(r.recipe[k])))
  let exchange=-1
  for(const n of order(options.length,randomGenerator(seed))){
    const x=options[n]
    if(keyOf(x)===keyOf(row.recipe[k])||uniqueActions&&k==='pose'&&excluded&&keyOf(x)===keyOf(excluded.pose))continue
    const recipe=assignPhoto(row.recipe,k,x)
    if(excluded&&combinationKey(recipe)===combinationKey(excluded))continue
    const j=used.get(combinationKey(recipe))
    if(j===undefined && (!unique||!seen.has(keyOf(x))))return {rows:rows.map((r,index)=>index===i?{...row,recipe}:r),exchange:-1}
    const other=unique?rows.findIndex(r=>keyOf(r.recipe[k])===keyOf(x)):j
    if(other!==undefined&&other>=0&&other!==i&&!rows[other].queued&&!rows[other].pinned&&!rows[other].missing?.length){
      const swapped=assignPhoto(rows[other].recipe,k,row.recipe[k])
      if(excluded&&combinationKey(swapped)===combinationKey(excluded))continue
      if(!unique||!used.has(combinationKey(swapped)))exchange=other
    }
  }
  if(exchange>=0)return {rows:rows.map((r,j)=>j===i?{...r,recipe:assignPhoto(row.recipe,k,rows[exchange].recipe[k])}:j===exchange?{...r,recipe:assignPhoto(r.recipe,k,row.recipe[k])}:r),exchange}
  throw Error('没有可换的新搭配，请放宽筛选或取消钉选')
}
