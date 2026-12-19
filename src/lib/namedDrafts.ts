import { recipeHasRestrictedReference } from './generationPrivacy'
import { workflowIdentity } from './comfyWorkflowParameters'
import { durableRecipe } from './persistentImages'
import { editorOptions, type DraftOptions, type StudioDraft } from './studioDraft'
import { isRunningHubProvider, RUNNINGHUB_APPS } from './runningHubEndpoints'
import { seedanceModel } from '@/services/seedanceModels'
import { PIXAI_MODELS } from '@/services/pixai'
import type { ApiConfig, RecipeState } from '@/types/gallery'

export const NAMED_DRAFTS_KEY = 'pose_atlas_named_drafts_v1'
export const NAMED_DRAFT_LIMIT = 12
export const DRAFT_NAME_LIMIT = 40
const MAX_BYTES = 64 * 1024 * 1024
const MAX_ONE = 20 * 1024 * 1024

export interface NamedDraft {
  id: string
  revision: number
  name: string
  updatedAt: number
  bytes: number
  draft: StudioDraft
}

export function normalizeDraftName(value: string) {
  const name = value.normalize('NFKC').replace(/[\u200b\u2060\ufeff\p{Bidi_Control}]/gu, '').trim().replace(/\s+/g, ' ')
  // Preserve joiners in emoji and natural-language text, but reject a name made
  // entirely of formatting/control characters that would leave a blank row.
  return /[^\s\p{Control}\p{Default_Ignorable_Code_Point}]/u.test(name) ? name : ''
}

export function sameDraftName(left: string, right: string) {
  return normalizeDraftName(left).toLowerCase() === normalizeDraftName(right).toLowerCase()
}

/** A personal-archive import can reuse both the deleted ID and revision 1.
 * Destructive actions and restore must still target the exact reviewed draft. */
export function reviewedDraft(rows: NamedDraft[] | undefined, observed: NamedDraft): NamedDraft {
  const current = rows?.find(row => row.id === observed.id)
  if (!current || current.revision !== observed.revision || current.updatedAt !== observed.updatedAt ||
      current.name !== observed.name || current.bytes !== observed.bytes ||
      JSON.stringify(current.draft) !== JSON.stringify(observed.draft)) {
    throw new Error('此草稿已在其他页面更改，请重新打开后再操作。')
  }
  return current
}

export type NamedDraftEdit =
  | { action: 'save'; id: string; name: string; updatedAt: number; draft: StudioDraft; replaceRevision?: number }
  | { action: 'remove'; id: string; replaceRevision: number }

export function editNamedDrafts(previous: NamedDraft[] | undefined, edit: NamedDraftEdit) {
  const before = previous ?? []
  if (!Array.isArray(before)) throw new Error('无法读取本地草稿。')
  const existing = before.find(row => row.id === edit.id)
  if (edit.replaceRevision !== undefined && existing?.revision !== edit.replaceRevision) {
    throw new Error('此草稿已在其他页面更改，请重新打开后再操作。')
  }
  if (edit.action === 'remove') return before.filter(row => row.id !== edit.id)
  if (existing && edit.replaceRevision === undefined) throw new Error('已有同名草稿，请先确认覆盖。')
  const name = normalizeDraftName(edit.name)
  if (!name || Array.from(name).length > DRAFT_NAME_LIMIT) throw new Error('草稿名称须为 1–40 个字符。')
  if (before.some(row => row.id !== edit.id && sameDraftName(row.name, name))) {
    throw new Error('已有同名草稿，请先确认覆盖。')
  }
  if (!existing && before.length >= NAMED_DRAFT_LIMIT) throw new Error('草稿架已满，请先删除不再需要的草稿。')
  const bytes = new TextEncoder().encode(JSON.stringify(edit.draft)).byteLength
  if (bytes > MAX_ONE || bytes + before.filter(row => row.id !== edit.id).reduce((sum, row) => sum + row.bytes, 0) > MAX_BYTES) {
    throw new Error('草稿图片占用过大，请减少参考图或删除不用的草稿。')
  }
  return [{ id: edit.id, name, updatedAt: edit.updatedAt, revision: (existing?.revision ?? 0) + 1, bytes, draft: edit.draft },
    ...before.filter(row => row.id !== edit.id)]
}

function selectedOptions(saved: DraftOptions) {
  const options = { ...saved }
  const provider = options.activeProvider
  options.models = { [provider]: options.models[provider] }
  if (provider === 'seedance') {
    const id = options.models[provider]!.model
    options.seedance = { [id]: options.seedance[id] }
  } else options.seedance = {}
  if (options.parameters) {
    const one = Object.entries(options.parameters).find(([key]) => key === provider)
    options.parameters = one ? Object.fromEntries([one]) : {}
  }
  options.oneProvider = true
  return options
}

export async function captureNamedDraft(recipe: RecipeState, prompt: string | null, config: ApiConfig): Promise<StudioDraft> {
  const options = selectedOptions(editorOptions(config, true))
  const refs = config.activeProvider === 'comfyui' && options.parameters?.comfyui?.workflowId === recipe.workflowImagesIdentity
    ? recipe : { ...recipe, workflowImages: undefined, workflowImagesIdentity: undefined }
  return { recipe: await durableRecipe(refs, true), prompt, options }
}

export function prepareNamedDraft(row: NamedDraft, config: ApiConfig, safeMode: boolean): StudioDraft {
  const { recipe, options, prompt } = row.draft
  if (safeMode && recipeHasRestrictedReference(recipe)) {
    throw new Error('此草稿含安全模式隐藏的素材，未替换当前草稿。')
  }
  const provider = options?.activeProvider
  const choice = options?.models?.[provider]
  const invalid = !Object.hasOwn(config.providers, provider) || !options?.seedance ||
    (prompt !== null && typeof prompt !== 'string') ||
    typeof choice?.model !== 'string' || !choice.model.trim() || typeof choice.customModel !== 'string' ||
    (provider !== 'comfyui' && choice.model === 'custom' && !choice.customModel.trim()) ||
    (provider === 'seedance' && !seedanceModel(choice.model)) ||
    (provider === 'pixai' && !PIXAI_MODELS.some(entry => entry.value === choice.model)) ||
    (isRunningHubProvider(provider) && choice?.model !== RUNNINGHUB_APPS[provider].appId) ||
    (provider === 'comfyui' && options.parameters?.comfyui?.workflowId !== workflowIdentity(config.comfyuiParams.workflowJson))
  if (invalid) throw new Error('此草稿的模型或工作流不再匹配，未替换当前草稿。')
  return structuredClone({ recipe, options: selectedOptions(options), prompt })
}
