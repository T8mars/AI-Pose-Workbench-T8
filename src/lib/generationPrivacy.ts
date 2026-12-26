import { isNsfwCostume, isNsfwPose } from '@/api/gallery'
import { isProtectedLocalOutput, outputIsPrivate, recipeIsPrivate } from './manualPrivacy'
export { isProtectedLocalOutput }
import type { GenerationHistoryItem, RecipeState } from '@/types/gallery'

export type KnownMediaStatus = 'restricted' | 'unclassified' | 'no-restriction-mark'
export function recipeHasRestrictedReference(recipe: RecipeState | null | undefined) {
  return Boolean(recipeIsPrivate(recipe) || recipe?.portrait?.settingCard?.restricted || recipe?.editBranch?.restricted || recipe?.pose && isNsfwPose(recipe.pose) || recipe?.costume && isNsfwCostume(recipe.costume))
}

/** Uses stored markers, not an image-content classifier. */
export function historyMediaStatus(item: GenerationHistoryItem): KnownMediaStatus {
  if (outputIsPrivate(item) || item.importedWork?.restricted || recipeHasRestrictedReference(item.snapshot?.recipe)) return 'restricted'
  return 'unclassified'
}
