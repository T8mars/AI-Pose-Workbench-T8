import type { QueryClient } from '@tanstack/react-query'
import type { RecipeState } from '@/types/gallery'
import { posesQuery, portraitsQuery, costumesQuery, isNsfwCostume, isNsfwPose } from '@/api/gallery'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { type PhotoItem, type PhotoSlot, photoSlots } from './photoPlan'
import { recipeIsPrivate } from './manualPrivacy'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { validDepthPath } from './recipeImages'
import { skippedPose } from './poseSkips'
import { idbRead } from './idbStorage'
import { PERSONAL_KEYS } from './personalArchive'
import { selectCostumeView } from './costumeSources'
import { fanFullCostume, loadFanIndex } from './fanPackStorage'

// Picking/undo never uploads anything or sends a generation. Check current
// memberships, not the thumbnail, cached visibility, or an old ID by itself.
export async function validateReferences(client:QueryClient, recipe:RecipeState, safe:boolean, slots: readonly PhotoSlot[]=photoSlots) {
  const missing='素材已移除、变更或不可见，请重新选择。'
  if(safe && recipeHasRestrictedReference(recipe))throw Error(missing)
  if(recipe.pose && slots.includes('pose') && (skippedPose(recipe.pose)||!validDepthPath(recipe.pose)))throw Error(missing)
  for(const slot of slots) {
    const item=recipe[slot]
    if(!item)continue
    let items:PhotoItem[]
    if(item.source==='fan'){
      if(safe || slot!=='costume')throw Error(missing)
      const current=(await loadFanIndex()).albums.flatMap(a=>a.items).find(x=>x.id===item.id)
      if(!current || (await fanFullCostume(current)).原图!==item.原图)throw Error(missing)
      continue
    }
    if(item.source==='upload'){
      // Direct uploads live only in the draft. User-library entries, on the
      // other hand, must still exist in IndexedDB with their original bytes.
      const direct='分区' in item?item.分区==='上传':item.分类==='上传'
      if(direct && /^data:image\//i.test(item.原图))continue
      items=(await idbRead<PhotoItem[]>(PERSONAL_KEYS[slot]))??[]
    } else if(slot==='portrait')items=await client.ensureQueryData(portraitsQuery)
    else if(slot==='costume')items=await client.ensureQueryData(costumesQuery)
    else items=(await client.ensureQueryData(posesQuery)).items
    const same=items.find(x=>x.id===item.id && x.source===item.source)
    if(!same)throw Error(missing)
    if(safe && ('服装名称' in same ? isNsfwCostume(same) : '体系' in same && isNsfwPose(same)))throw Error(missing)
    const view='服装名称' in same ? selectCostumeView(same,recipe.costume?.selectedView) : same
    if(view.原图!==item.原图)throw Error(missing)
  }
  if(safe && recipeIsPrivate(recipe,await readPrivacyMarks()))throw Error(missing)
}
