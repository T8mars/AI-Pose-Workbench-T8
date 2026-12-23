import type { ApiConfig, GenerationHistoryItem, ImageProviderId, RecipeState, SeedanceParams } from '@/types/gallery'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { isRunningHubProvider, RUNNINGHUB_APPS } from './runningHubEndpoints'
import { poseImagePath, referenceImageUrl } from './recipeImages'
import { workflowIdentity } from './comfyWorkflowParameters'
import { seedanceModel } from '@/services/seedanceModels'
import { normalizeHair } from './hairDesign'
import { activeCharacterViews } from './characterAngles'
import { STYLE_CARD_NOTE_LIMIT } from './stylePresets'

export const DRAFT_PROMPT_KEY = 'pose_atlas_draft_prompt_v1'
export const DRAFT_OPTIONS_KEY = 'pose_atlas_draft_options_v1'
export const DRAFT_UNDO_KEY = 'pose_atlas_draft_undo_v1'

type ModelChoice = Pick<ApiConfig['providers'][ImageProviderId], 'model' | 'customModel'>
type ComfyEditorOptions = Pick<ApiConfig['comfyuiParams'],
  'promptNodeId' | 'portraitNodeId' | 'costumeNodeId' | 'poseNodeId' | 'stitchedNodeId' |
  'inputMode' | 'randomizeSeed' | 'timeoutSec' | 'parameterOverrides'> & { workflowId: string }
interface EditorParameters {
  gpt?: ApiConfig['gptParams']
  gemini?: ApiConfig['geminiParams']
  pixai?: ApiConfig['pixaiParams']
  qwen?: ApiConfig['qwenParams']
  doubao?: ApiConfig['doubaoParams']
  comfyui?: ComfyEditorOptions
}
export interface DraftOptions {
  activeProvider: ImageProviderId
  stylePreset: string
  styleCardNote?: string
  hair?: ApiConfig['hair']
  sendStitchedSheet: boolean
  models: Partial<Record<ImageProviderId, ModelChoice>>
  seedance: Record<string, SeedanceParams | undefined>
  parameters?: EditorParameters
  oneProvider?: boolean
}
export interface StudioDraft {
  recipe: RecipeState
  prompt: string | null
  options: DraftOptions
  /** Private, one-level undo only. Never included in a portable draft. */
  previousComfyProfile?: ApiConfig['comfyuiParams']
}
const seedanceKeys = ['resolution', 'ratio', 'format', 'quality', 'width', 'height', 'size', 'background', 'watermark', 'seed', 'negativePrompt', 'promptExtend', 'promptExtendMode'] as const

function copySeedance(params: SeedanceParams | undefined): SeedanceParams | undefined {
  if (!params || typeof params !== 'object') return undefined
  return Object.fromEntries(seedanceKeys.flatMap(key => {
    const value = params[key]
    return ['boolean', 'string', 'number'].includes(typeof value) ? [[key, value]] : []
  }))
}

export function editorOptions(config: ApiConfig, full = false): DraftOptions {
  const models: DraftOptions['models'] = {}
  for (const provider of Object.keys(config.providers) as ImageProviderId[]) {
    const { model, customModel } = config.providers[provider]
    models[provider] = { model, customModel }
  }
  const seedance = Object.fromEntries(Object.entries(config.seedanceParams).filter(([key]) => seedanceModel(key)).map(([key, val]) => [key, copySeedance(val)]))
  const { gptParams: g, geminiParams: gem, pixaiParams: pix, qwenParams: q, doubaoParams: d, comfyuiParams: c } = config
  const parameters: EditorParameters | undefined = full ? structuredClone({
    gpt: { endpointMode: g.endpointMode, size: g.size, quality: g.quality, inputFidelity: g.inputFidelity,
      background: g.background, outputFormat: g.outputFormat, moderation: g.moderation },
    gemini: { endpointMode: gem.endpointMode, aspectRatio: gem.aspectRatio, imageSize: gem.imageSize },
    pixai: { aspectRatio: pix.aspectRatio, size: pix.size, mode: pix.mode, negativePrompt: pix.negativePrompt, seed: pix.seed },
    qwen: { size: q.size, promptExtend: q.promptExtend, watermark: q.watermark, negativePrompt: q.negativePrompt, n: q.n },
    doubao: { size: d.size, sequentialImageGeneration: d.sequentialImageGeneration, watermark: d.watermark, responseFormat: d.responseFormat },
    comfyui: { workflowId: workflowIdentity(c.workflowJson), inputMode: c.inputMode, promptNodeId: c.promptNodeId, portraitNodeId: c.portraitNodeId,
      costumeNodeId: c.costumeNodeId, poseNodeId: c.poseNodeId, stitchedNodeId: c.stitchedNodeId, randomizeSeed: c.randomizeSeed,
      timeoutSec: c.timeoutSec, parameterOverrides: c.parameterOverrides },
  }) : undefined
  return { parameters, activeProvider: config.activeProvider, stylePreset: config.stylePreset, styleCardNote:config.styleCardNote, hair:normalizeHair(config.hair), sendStitchedSheet: config.sendStitchedSheet, models, seedance }
}

/** Editor state only. Never take keys, URLs, proxy settings or workflow JSON from a history item. */
export function withEditorOptions(config: ApiConfig, options: DraftOptions): ApiConfig {
  if (!options || !Object.hasOwn(config.providers, options.activeProvider) || !options.models || !options.seedance) return config
  const providers = { ...config.providers }
  for (const provider of Object.keys(config.providers) as ImageProviderId[]) {
    const model = options.models[provider]
    if (typeof model?.model !== 'string' || typeof model.customModel !== 'string') continue
    if (provider === 'seedance' && !seedanceModel(model.model)) continue
    if (isRunningHubProvider(provider) && model.model !== RUNNINGHUB_APPS[provider].appId) continue
    providers[provider] = { ...config.providers[provider], model: model.model, customModel: model.customModel }
  }
  const editor = options.parameters
  const nextSeedance = Object.fromEntries(Object.entries(options.seedance).filter(([key]) => seedanceModel(key)).map(([key, val]) => [key, copySeedance(val)]))
  const comfy = editor?.comfyui
  const { workflowId, ...workflowOptions } = comfy ?? {}
  return {
    ...config, providers, activeProvider: options.activeProvider,
    gptParams: editor?.gpt ?? config.gptParams,
    geminiParams: editor?.gemini ?? config.geminiParams,
    pixaiParams: editor?.pixai ?? config.pixaiParams,
    qwenParams: editor?.qwen ?? config.qwenParams,
    doubaoParams: editor?.doubao ?? config.doubaoParams,
    comfyuiParams: workflowId && workflowId === workflowIdentity(config.comfyuiParams.workflowJson)
      ? { ...config.comfyuiParams, ...workflowOptions } : config.comfyuiParams,
    stylePreset: typeof options.stylePreset === 'string' ? options.stylePreset : config.stylePreset,
    hair: normalizeHair(options.hair),
    styleCardNote: typeof options.styleCardNote==='string' && options.styleCardNote.length<=STYLE_CARD_NOTE_LIMIT ? options.styleCardNote : undefined,
    sendStitchedSheet: typeof options.sendStitchedSheet === 'boolean' ? options.sendStitchedSheet : config.sendStitchedSheet,
    seedanceParams: options.oneProvider ? { ...config.seedanceParams, ...nextSeedance } : nextSeedance,
  }
}

export function historyDraft(item: GenerationHistoryItem, config: ApiConfig, safeMode: boolean): StudioDraft {
  const snap = item.snapshot
  if (!snap?.recipe || !snap.settings || typeof snap.prompt !== 'string') throw new Error('这条记录没有完整生成快照。')
  const provider = snap.settings.activeProvider
  if (provider !== 'seedance' && !isRunningHubProvider(provider)) throw new Error('该渠道暂不支持整套恢复，可单独复用参考图和提示词。')
  const choice = snap.models?.[provider]
  if (!choice || (provider === 'seedance' ? !seedanceModel(choice.model) : choice.model !== RUNNINGHUB_APPS[provider].appId)) {
    throw new Error('历史模型已不可用；未替换当前草稿。')
  }
  if (safeMode && recipeHasRestrictedReference(snap.recipe)) {
    throw new Error('历史配方含被安全模式隐藏的素材；未替换当前草稿。')
  }
  // Auxiliary views belong to one portrait. Never silently drop them or bind
  // an older face's auxiliary inputs when restoring a generation snapshot.
  if (snap.recipe.characterAngles && !activeCharacterViews(snap.recipe).length) {
    throw new Error('辅助角图片无法读取。')
  }
  const recipe: RecipeState = structuredClone({ portrait: snap.recipe.portrait ?? null,
    ...(snap.recipe.characterAngles ? {characterAngles:snap.recipe.characterAngles} : {}), costume: snap.recipe.costume ?? null, pose: snap.recipe.pose ?? null, extraImages: snap.recipe.extraImages ?? [], privateLocal: snap.recipe.privateLocal, editBranch: snap.recipe.editBranch })
  const options = editorOptions(config)
  options.activeProvider = provider
  options.stylePreset = snap.settings.stylePreset
  options.hair = normalizeHair(snap.settings.hair)
  // The history prompt already includes the applied style layer as submitted.
  options.styleCardNote = undefined
  options.sendStitchedSheet = snap.settings.sendStitchedSheet
  options.models[provider] = { model: choice.model, customModel: choice.customModel || '' }
  if (provider === 'seedance') options.seedance[choice.model] = copySeedance(snap.settings.seedanceParams?.[choice.model])
  return { recipe, options, prompt: snap.prompt }
}

export async function validateDraftImages(recipe: RecipeState, read: typeof fetch = (input, init) => fetch(input, init), strictLocal=false) {
  const refs: [string, string | undefined][] = []
  if (recipe.portrait) refs.push(['人像', recipe.portrait.原图 || recipe.portrait.缩略图])
  if (recipe.costume) refs.push(['服装', recipe.costume.预览图 || recipe.costume.原图 || recipe.costume.缩略图])
  if (recipe.pose) refs.push(['姿势', poseImagePath(recipe.pose)])
  for (const entry of recipe.extraImages || []) refs.push(['附加参考', entry.url])
  for (const entry of Object.values(recipe.workflowImages || {})) refs.push(['工作流参考图', entry.url])
  const missing = await Promise.all(refs.map(async ([label, value]) => {
    if (!value || value.startsWith('blob:') || value.startsWith('//')) return label
    if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z\d+/]/i.test(value)) return null
    const url = referenceImageUrl(value)
    if (!/^\/(?:img|thumbs|assets)\//.test(url) && (strictLocal || !/^https:\/\/[^/@]+(?:\/|$)/i.test(url))) return label
    try {
      const res = await read(url, { method: 'HEAD', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000), ...(strictLocal?{redirect:'error'} as const:{}) })
      return res.ok && res.headers.get('content-type')?.startsWith('image/') ? null : label
    } catch { return label }
  }))
  if (missing.some(Boolean)) throw new Error('找不到历史配方的参考图；未替换当前草稿。')
}
