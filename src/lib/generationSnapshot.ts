import type { ApiConfig, GenerationSnapshot, RecipeState } from '@/types/gallery'
import { durableRecipe } from './persistentImages'
export { durableImage } from './persistentImages'

export async function snapshotGeneration(recipe: RecipeState, config: ApiConfig, prompt: string, { keepRemoteReferences = false, privateLocal = false } = {}): Promise<GenerationSnapshot> {
  const {providers, ...settings} = structuredClone(config)
  const models = Object.fromEntries(Object.entries(providers).map(([key, value]) => [key, {model: value.model, customModel: value.customModel}])) as GenerationSnapshot['models']
  return {recipe: await durableRecipe(recipe, keepRemoteReferences || config.activeProvider === 'seedance', privateLocal || (config.activeProvider === 'comfyui' && config.comfyuiParams.profileLocalOnly === true && recipe.editBranch?.target !== 'mask')), prompt, settings, models}
}
