import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { posesQuery, isNsfwPose } from '@/api/gallery'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStudio } from '@/store/studioStore'
import { assetIsPrivate } from '@/lib/manualPrivacy'
import { skippedPose,poseSkips } from '@/lib/poseSkips'
import { validDepthPath } from '@/lib/recipeImages'
import { validateReferences } from '@/lib/validateReferences'
import { toast } from '@/lib/notifications'
import { t, term } from '@/i18n'

export function QuickPoseAngle({disabled,onChecking}:{disabled:boolean;onChecking:(reading:boolean)=>void}) {
  const {recipe,referenceEdits,privacyMarks,privacyReady,safeMode,photoLocks}=useStudio()
  const client=useQueryClient()
  const {pose}=recipe
  const {data}=useQuery({...posesQuery,enabled:!!pose&&pose.source!=='upload'&&privacyReady})
  const checking=useRef(false)
  if(!privacyReady || !pose?.角度 || pose.source==='upload' || !data)return null
  const key=pose.体系+'|'+(pose.姿势编号||pose.id)
  const group=data.groups.find(g=>g.key===key)
  if(!group?.items.some(p=>p.id===pose.id && p.source===pose.source))return null
  const skip=poseSkips()
  const views=group.order.filter(p=>p.角度 && p.source===pose.source && !skippedPose(p,skip) &&
    (!safeMode || (!assetIsPrivate(p,privacyMarks) && !isNsfwPose(p))) && validDepthPath({...p,useDepth:!!pose.useDepth}))
  if(views.length<2 || !views.some(p=>p.id===pose.id))return null
  async function select(value:string) {
    const item=views.find(p=>p.id===value)
    if(disabled || !item || checking.current || item.id===pose?.id)return
    checking.current=true;onChecking(true)
    try{
      const next={...item,useDepth:!!pose?.useDepth}
      await validateReferences(client,{...recipe,pose:next},safeMode,['pose'])
      referenceEdits.apply(recipe,{pose:next})
    }catch{toast.error(t('素材已移除、变更或不可见，请重新选择。'))}
    finally{checking.current=false;onChecking(false)}
  }
  return <Select value={pose.id} onValueChange={id=>void select(id)} disabled={disabled || photoLocks.pose}>
    <SelectTrigger size="sm" aria-label={t('同组换机位')} className="h-7 max-w-full rounded-md px-2 text-xs">{t('机位')} · <SelectValue/></SelectTrigger>
    <SelectContent>{views.map(p=><SelectItem key={p.id} value={p.id}>
      {term(p.角度)}{views.some(x=>x.id!==p.id && x.角度===p.角度)?' · '+p.id:''}
    </SelectItem>)}</SelectContent>
  </Select>
}
