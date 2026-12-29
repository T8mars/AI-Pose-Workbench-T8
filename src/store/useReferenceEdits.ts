import { useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { RecipeState } from '@/types/gallery'
import { emptyTrail, rememberReferences, sameSlot, travelReferences, type ReferenceChange, type CountChange } from '@/lib/referenceTrail'
import { photoSlots, type Locks, type PhotoSlot } from '@/lib/photoPlan'
import { validateReferences } from '@/lib/validateReferences'
import { skippedPose } from '@/lib/poseSkips'
import { validDepthPath } from '@/lib/recipeImages'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'

type EditSource = {
  recipe: RecipeState; depth: boolean; safe: boolean
  locks: {current:Locks}
  replace: (delta:ReferenceChange, depth:boolean)=>void
  canChange: ()=>boolean
  canReplace:(slot:PhotoSlot)=>boolean
}

export function useReferenceEdits(input:EditSource) {
  const cache=useQueryClient()
  const [history,setHistory]=useState(emptyTrail)
  const [traveling,setTraveling]=useState(false)
  const current=useRef(input)
  const latest=useRef(history)
  const busy=useRef(false)
  const {recipe,safe,depth,locks}=input
  useLayoutEffect(()=>{
    current.current=input
    latest.current=history
  })
  function update(next: typeof history) { latest.current=next;setHistory(next) }
  function clear() { update(emptyTrail()) }
  useLayoutEffect(()=>{latest.current=emptyTrail();setHistory(latest.current)},[safe])
  const available=(expected:RecipeState) => current.current.recipe===expected &&
    current.current.safe===safe && current.current.depth===depth && current.current.canChange()

  // A pick is a single operation even when it spans several tabs. Commit only
  // fields that belong to this edit, not the full draft captured by the dialog.
  function apply(expected:RecipeState,patch:ReferenceChange, count?:CountChange, mode?:boolean) {
    if(!available(expected)){toast.info(t('参考已发生变化，请重新选择。'));return false}
    const next={...expected,...patch}
    if('portrait' in patch && !('characterAngles' in patch) && !sameSlot(expected,next,'portrait'))next.characterAngles=undefined
    const slots=photoSlots.filter(k=>!sameSlot(expected,next,k))
    if(slots.some(k=>!input.canReplace(k)))return false
    if(slots.includes('pose') && next.pose && (!validDepthPath(next.pose)||skippedPose(next.pose))){
      toast.error(t('此视角已跳过或深度图不可用，请换一个。'));return false
    }
    const nextDepth=mode??(patch.pose && patch.pose.source!=='upload' ? !!patch.pose.useDepth : depth)
    const old=latest.current
    const step=rememberReferences(old,expected,next,depth,nextDepth,count)
    if(step===old)return true
    update(step)
    const delta={...patch}
    if(slots.includes('portrait'))delta.characterAngles=next.characterAngles
    current.current={...input,recipe:next,depth:nextDepth}
    input.replace(delta,nextDepth)
    if(!step.past.length)toast.info(t('本次参考过大，不保留撤销记录。'))
    return true
  }
  async function travel(redo:boolean, countToken?:string) {
    if(busy.current||!available(recipe))return
    const old=latest.current
    busy.current=true;setTraveling(true)
    try{
      const entry=travelReferences(old,redo,recipe,depth,locks.current,countToken)
      if(!entry)return
      await validateReferences(cache,entry.recipe,safe,entry.slots)
      if(!available(recipe) || old!==latest.current || entry.slots.some(k=>locks.current[k]))throw Error('参考已发生变化，请重新选择。')
      const {portrait,costume,pose,characterAngles}=entry.recipe
      input.replace({portrait,costume,pose,characterAngles},entry.depth)
      update(entry.trail)
      return entry.count
    }catch(err){
      const msg=err instanceof Error?err.message:''
      toast.error(t(msg==='请先在合成台解除固定，再更换该参考。'||msg==='参考已发生变化，请重新选择。'?msg:'素材已移除、变更或不可见，请重新选择。'))
    }finally{busy.current=false;setTraveling(false)}
  }
  return {apply,clear,travel,traveling,canUndo:!!history.past.length,canRedo:!!history.future.length}
}
