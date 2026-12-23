import type { GenerationHistoryItem } from '@/types/gallery'
import { historyImageType, ownedHistoryImage } from './historyMedia'
import { editableRasterHref } from './localInpaintBrowser'
import { isRunningHubProvider } from './runningHubEndpoints'
import { assertContactSubmask, type MaskedContactAudit } from './maskedContactReview'

export function contactMaskSource(item:GenerationHistoryItem) {
  const recipe=item.snapshot?.recipe,branch=recipe?.editBranch
  if(item.importedWork||!isRunningHubProvider(item.provider)||branch?.target!=='mask'||branch.template||
     branch.cloudProvider!==item.provider||!branch.parentId||!branch.referenceId||
     typeof branch.maskPng!=='string'||!branch.maskPng.startsWith('data:image/png;base64,')||
     historyImageType(item.imageUrl)!=='image/png'||!editableRasterHref(item.imageUrl))return
  const source=Array.isArray(recipe?.extraImages)&&recipe.extraImages.find(x=>x?.id===branch.referenceId&&editableRasterHref(x.url))
  if(!source)return
  return { itemId:item.id,parentId:branch.parentId,referenceId:branch.referenceId,provider:item.provider,
    before:source.url,mask:branch.maskPng,result:item.imageUrl,width:branch.width,height:branch.height }
}

export type ContactMaskSource=NonNullable<ReturnType<typeof contactMaskSource>>
export type ContactMaskHandoff={binding:ContactMaskSource;matte:Uint8Array}
export function contactMaskMatchesParent(binding:ContactMaskSource,original:GenerationHistoryItem|undefined) {
  // A prepared handoff must render entirely offline. Paths/old results cannot substitute for this source.
  return Boolean(original&&!original.importedWork&&original.id===binding.parentId&&(binding.before.startsWith('data:')||ownedHistoryImage(binding.before))&&original.imageUrl===binding.before)
}

export function verifyContactMaskOrigin(binding:ContactMaskSource,review:GenerationHistoryItem|undefined,
    original:GenerationHistoryItem|undefined,input:{cloudProvider:string;width:number;height:number}) {
  const live=review&&contactMaskSource(review)
  return !!live&&contactMaskMatchesParent(binding,original)&&
    (Object.keys(live) as (keyof ContactMaskSource)[]).every(key=>live[key]===binding[key])&&
    input.cloudProvider===binding.provider&&input.width===binding.width&&input.height===binding.height
}

export function prepareContactMaskHandoff(binding:ContactMaskSource,audit:MaskedContactAudit,initial:Uint8Array,
    working:Uint8Array,locked?:Uint8Array):ContactMaskHandoff {
  if(binding.width!==audit.width||binding.height!==audit.height||audit.outsideChanged!==0)
    throw new Error('invalid-contact-handoff')
  assertContactSubmask(audit,initial)
  assertContactSubmask(audit,working)
  if(!working.some(Boolean)||!working.some(v=>v===0)||
    (locked&&(!(locked instanceof Uint8Array)||locked.length!==working.length||locked.some((v,i)=>v!==0&&initial[i]!==working[i]))))
    throw new Error('invalid-contact-handoff')
  return {binding:{...binding},matte:working.slice()}
}
