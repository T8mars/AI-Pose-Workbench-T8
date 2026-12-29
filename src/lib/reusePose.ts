import type { GenerationHistoryItem, RecipeState } from '@/types/gallery'
import { durableHistoryMedia,historyImageHandle,HISTORY_KEY } from './historyMedia'
import { localProjectImage } from './projectGallery'
import { outputIsPrivate,recipeIsPrivate } from './manualPrivacy'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { independentReferences } from './requestReferences'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { idbReadMany } from './idbStorage'
import { activeCharacterViews } from './characterAngles'
import { sameAngles } from './referenceTrail'
import { itemKey } from './photoPlan'

export function hasLook(item:GenerationHistoryItem){
  const r=item.snapshot?.recipe
  return !!r?.portrait && !r.portrait.settingCard && !!r.costume && !r.editBranch &&
    !item.importedWork && item.snapshot?.settings?.activeProvider!=='comfyui'
}
export async function originalLook(item:GenerationHistoryItem) {
  const r=item.snapshot!.recipe
  // Only copy the discrete references, never the result, approval, account,
  // prompt or an edit mask. Resolve local Blob handles before using a draft.
  return durableHistoryMedia({portrait:r.portrait,costume:r.costume,pose:r.pose,characterAngles:r.characterAngles})
}
async function decodable(source:string) {
  const url=localProjectImage(source)
  if(!url)throw Error('missing')
  const image=new Image()
  image.src=url
  await image.decode()
}
export async function checkLook(item:GenerationHistoryItem, next:RecipeState, safe:boolean) {
  if(!hasLook(item) || !next.portrait || !next.costume || !next.pose ||
    next.characterAngles && !activeCharacterViews(next).length)throw Error('missing')
  const images=independentReferences(next).filter(row=>row.kind!=='extra')
  if(images.length<3)throw Error('missing')
  for(const source of new Set([next.portrait.原图,next.costume.原图,...images.map(row=>row.source),
    ...activeCharacterViews(next).filter(v=>v.enabled!==false).map(v=>v.png)])){
    await decodable(source)
  }
  const [stored]=await idbReadMany([HISTORY_KEY]) as [GenerationHistoryItem[]|undefined]
  const current=stored?.find(row=>row.id===item.id && row.createdAt===item.createdAt)
  const marks=await readPrivacyMarks()
  if(!current || !hasLook(current) || historyImageHandle(item.imageUrl)!==current.imageUrl ||
    outputIsPrivate(current,marks)||recipeIsPrivate(next,marks)||
    safe && (recipeHasRestrictedReference(next)||recipeHasRestrictedReference(current.snapshot!.recipe)))throw Error('missing')
  const sent=item.snapshot!.recipe.characterAngles
  if(!sameAngles(sent,current.snapshot!.recipe.characterAngles)||!sameAngles(sent,next.characterAngles))throw Error('changed')
  for(const key of ['portrait','costume','pose'] as const) {
    const a=item.snapshot!.recipe[key],b=current.snapshot!.recipe[key]
    if(itemKey(a)!==itemKey(b) || (a&&historyImageHandle(a.原图)!==b?.原图))throw Error('changed')
  }
}
