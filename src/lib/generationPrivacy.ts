import { isNsfwCostume, isNsfwPose } from '@/api/gallery'
import type { GenerationHistoryItem, RecipeState } from '@/types/gallery'

export type KnownMediaStatus = 'restricted' | 'unclassified' | 'no-restriction-mark'
export function recipeHasRestrictedReference(recipe: RecipeState | null | undefined) {
  return Boolean(recipe?.pose && isNsfwPose(recipe.pose) || recipe?.costume && isNsfwCostume(recipe.costume))
}

/** Uses stored markers, not an image-content classifier. */
export function historyMediaStatus(item: GenerationHistoryItem): KnownMediaStatus {
  if (item.importedWork?.restricted || recipeHasRestrictedReference(item.snapshot?.recipe)) return 'restricted'
  return item.snapshot ?? item.importedWork ? 'no-restriction-mark' : 'unclassified'
}
