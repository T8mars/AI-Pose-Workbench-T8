import { itemKey, photoSlots, type Locks, type PhotoSlot } from './photoPlan'
import type { RecipeState } from '@/types/gallery'

export type References = Pick<RecipeState,PhotoSlot|'characterAngles'>
export type ReferenceChange = Partial<References>
export type CountChange = { before: number; after: number; token: string }
type Edit = { before: ReferenceChange; after: ReferenceChange; slots: PhotoSlot[]; depth?: [boolean,boolean]; count?: CountChange; size: number }
export type Trail = { past: Edit[]; future: Edit[] }
export const emptyTrail = (): Trail => ({past:[],future:[]})

export function sameAngles(a: References['characterAngles'], b: References['characterAngles']) {
  return a===b || (a?.portraitId===b?.portraitId && a?.views.length===b?.views.length &&
    !!a?.views.every((v,i)=>v.kind===b?.views[i]?.kind && v.png===b.views[i].png && v.enabled===b.views[i].enabled))
}

export function sameSlot(a: ReferenceChange,b: ReferenceChange,k: PhotoSlot) {
  return itemKey(a[k]??null)===itemKey(b[k]??null) && a[k]?.原图===b[k]?.原图 &&
    (k!=='portrait' || sameAngles(a.characterAngles,b.characterAngles))
}

function pick(state: References, slots: PhotoSlot[]) {
  const patch:ReferenceChange={}
  if(slots.includes('portrait')) { patch.portrait=state.portrait; patch.characterAngles=state.characterAngles }
  if(slots.includes('costume')) patch.costume=state.costume
  if(slots.includes('pose')) patch.pose=state.pose
  return patch
}

// Store only changed slots, never an entire draft, provider, prompt, frame, or image result.
function footprint(value: ReferenceChange) {
  const urls=photoSlots.flatMap(k=>[value[k]?.原图,value[k]?.缩略图])
  for(const view of value.costume?.views??[]) urls.push(view.原图,view.预览图,view.缩略图)
  for(const view of value.characterAngles?.views??[])urls.push(view.png)
  let size=0
  for(const url of new Set(urls)) size+=url?.length ?? 0
  return size
}
export function rememberReferences(trail: Trail, from: References, to: References, beforeDepth: boolean, afterDepth: boolean, count?: CountChange): Trail {
  const slots=photoSlots.filter(k=>!sameSlot(from,to,k))
  if(!slots.length && beforeDepth===afterDepth && (!count || count.after===count.before))return trail
  const before=pick(from,slots),after=pick(to,slots)
  const step:Edit={before,after,slots,size:footprint(before)+footprint(after)}
  if(beforeDepth!==afterDepth)step.depth=[beforeDepth,afterDepth]
  if(count && count.after!==count.before)step.count=count
  const past=[...trail.past,step].slice(-24)
  let budget=48*1024*1024
  for(let i=past.length-1;i>=0;i--){
    budget-=past[i].size
    if(budget<0){past.splice(0,i+1);break}
  }
  return {past,future:[]}
}

export function travelReferences(trail: Trail, reverse: boolean, now: RecipeState, depth: boolean, locks: Locks, token?: string) {
  const step=(reverse?trail.future:trail.past).at(-1)
  if(!step)return
  const from=reverse?step.before:step.after, to=reverse?step.after:step.before
  if(step.slots.some(k=>locks[k]))throw Error('请先在合成台解除固定，再更换该参考。')
  if(step.slots.some(k=>!sameSlot(from,now,k)) || (step.depth && step.depth[reverse?0:1]!==depth))
    throw Error('参考已发生变化，请重新选择。')
  const next = reverse ? {past:[...trail.past,step],future:trail.future.slice(0,-1)}
    : {past:trail.past.slice(0,-1),future:[...trail.future,step]}
  return {trail:next, recipe:{...now,...to}, depth:step.depth?.[reverse?1:0]??depth, slots:step.slots,
    count:step.count && token && step.count.token===token ? (reverse?step.count.after:step.count.before) : undefined}
}
