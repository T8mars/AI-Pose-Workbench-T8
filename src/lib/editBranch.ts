import { t } from '@/i18n'
import { inpaintGeometry } from './localInpaintRaster'
import { isRunningHubProvider } from './runningHubEndpoints'
import { INPAINT_TEMPLATES_ENABLED, INPAINT_TEMPLATE_PROMPT_LIMIT, isInpaintTemplate } from './localInpaintTemplates'
import { isRetouchColor } from './localInpaintColor'
import { characterAngleContract } from './characterAngles'
import { editableRasterHref, type MaskedEditInput } from './localInpaintBrowser'
import { getWorkflowImages, workflowIdentity } from './comfyWorkflowParameters'
import { outputIsPrivate, recipeIsPrivate } from './manualPrivacy'
import { historyMediaStatus } from './generationPrivacy'
import { editorOptions, type StudioDraft } from './studioDraft'
import type { ApiConfig, EditBranchReference, GenerationHistoryItem, RecipeState } from '@/types/gallery'

export type EditBranchChoices = { reuseSettings: boolean; keepReferences: boolean; comfyNodeId?: string }

export function branchComfyInputs(config: ApiConfig) {
  if (config.comfyuiParams.inputMode === 't2i') return []
  return getWorkflowImages(config.comfyuiParams.workflowJson, characterAngleContract(config.comfyuiParams).reserved)
}

export function editBranchAvailableConfig(item: GenerationHistoryItem, config: ApiConfig, reuseSettings: boolean): ApiConfig {
  const s = item.snapshot
  if (!reuseSettings || !s?.models || !s.settings || !Object.hasOwn(config.providers, s.settings.activeProvider)) return config
  const provider = s.settings.activeProvider
  const old = s.models[provider]
  if (!old?.model) return config
  const sameComfy = provider === 'comfyui' && workflowIdentity(config.comfyuiParams.workflowJson)
    && workflowIdentity(config.comfyuiParams.workflowJson) === workflowIdentity(s.settings.comfyuiParams?.workflowJson || '')
  return { ...config, ...s.settings,
    comfyuiParams: sameComfy ? {...config.comfyuiParams, ...s.settings.comfyuiParams, workflowJson: config.comfyuiParams.workflowJson } : config.comfyuiParams,
    providers: { ...config.providers, [provider]: { ...config.providers[provider], model: old.model, customModel: old.customModel } },
    // Provider connection, authorizations and transport do not come from history.
    useProxy: config.useProxy, imagePassMode: config.imagePassMode,
    sendStitchedSheet: false,
  }
}

export function activeEditSource(recipe: RecipeState): EditBranchReference | undefined {
  const branch = recipe.editBranch
  if (!branch) return undefined
  const ref = branch.target === 'workflow' ? recipe.workflowImages?.[branch.nodeId]
    : (recipe.extraImages || []).find(item => item.id === branch.referenceId)
  return ref?.id === branch.referenceId && ref.url ? branch : undefined
}

export function editBranchIssue(recipe: RecipeState, config: ApiConfig, prompt: string) {
  if (!recipe.editBranch) return undefined
  if (!activeEditSource(recipe)) return t('找不到此编辑分支的成片参考。请恢复原草稿，或重新从成片开始。')
  const branch = recipe.editBranch
  if (branch.target === 'mask') {
    if (!isRunningHubProvider(branch.cloudProvider)) return t('旧蒙版草稿不会自动上传。请从原图重建并确认 RunningHub 地区。')
    if (config.activeProvider !== branch.cloudProvider) return t('局部修图必须使用保存草稿时确认的 RunningHub 地区。')
    if (recipeIsPrivate(recipe)) return t('私密成片不能发送到 RunningHub；未上传或提交。')
    if (recipe.portrait || recipe.costume || recipe.pose || (recipe.extraImages?.length ?? 0) !== 1) {
      return t('局部修图只接收原成片和蒙版。请移除额外参考图。')
    }
    if (branch.template !== undefined && !INPAINT_TEMPLATES_ENABLED) return t('该模板尚未开放。可从原成片重新创建自由蒙版草稿。')
    if(branch.targetColor!==undefined&&(!branch.template||!isRetouchColor(branch.targetColor)))return t('目标颜色须为有效的 6 位十六进制颜色。')
    if (branch.template !== undefined && (!isInpaintTemplate(branch.template) || !prompt.trim() || prompt.trim().length > INPAINT_TEMPLATE_PROMPT_LIMIT)) {
      return t('请用不超过 320 字描述模板要修改的背景或服装。')
    }
  } else if (branch.target === 'workflow') {
    if (config.activeProvider !== 'comfyui' || branch.workflowId !== workflowIdentity(config.comfyuiParams.workflowJson)
        || recipe.workflowImagesIdentity !== branch.workflowId || !branchComfyInputs(config).some(node => node.nodeId === branch.nodeId)
        || [config.comfyuiParams.portraitNodeId, config.comfyuiParams.costumeNodeId, config.comfyuiParams.poseNodeId, config.comfyuiParams.stitchedNodeId].includes(branch.nodeId)) {
      return t('这个编辑分支绑定了原 ComfyUI 工作流的图片节点。恢复该工作流，或重新从成片开始。')
    }
  } else if (config.activeProvider === 'comfyui' || config.activeProvider === 'pixai') {
    return t('当前渠道不会发送这张成片参考。请选择支持附加参考的渠道，或在 ComfyUI 重新绑定节点。')
  }
  if (!prompt.trim()) return t('请先写明你要修改成片的哪一处。')
  return undefined
}

export function makeEditBranch(item: GenerationHistoryItem, current: ApiConfig, choices: EditBranchChoices, safe: boolean, referenceId: string): StudioDraft {
  const restricted = historyMediaStatus(item) === 'restricted'
  if (safe && restricted) throw new Error(t('安全模式下不能用该成片创建编辑分支。'))
  // Stable local image references only. Never fetch a foreign URL just by opening an edit draft.
  if (!editableRasterHref(item.imageUrl)) {
    throw new Error(t('找不到可编辑的本地成片，请先将它保存到本机。'))
  }
  const config = editBranchAvailableConfig(item, current, choices.reuseSettings)
  if (config.activeProvider === 'pixai') throw new Error(t('当前渠道不会发送这张成片参考。请选择支持附加参考的渠道，或在 ComfyUI 重新绑定节点。'))
  const previous = choices.keepReferences ? item.snapshot?.recipe : undefined
  const recipe: RecipeState = structuredClone(previous || { portrait: null, costume: null, pose: null, extraImages: [] })
  // Previous edit lineage is replaced, not copied into the unique new draft.
  if (recipe.editBranch?.target === 'extra' || recipe.editBranch?.target === 'mask') {
    const previousRef = recipe.editBranch.referenceId
    recipe.extraImages = recipe.extraImages?.filter(ref => ref.id !== previousRef)
  } else if (recipe.editBranch?.target === 'workflow') {
    const nodeId = recipe.editBranch.nodeId
    recipe.workflowImages = { ...recipe.workflowImages }
    delete recipe.workflowImages[nodeId]
  }
  const ref = { id: referenceId, name: t('待编辑成片'), url: item.imageUrl }
  const options = editorOptions(config, true)
  options.sendStitchedSheet = false
  const provenance = { parentId: item.id, referenceId, restricted, ...(outputIsPrivate(item) ? {privateLocal:true as const} : {}) }
  if (config.activeProvider === 'comfyui') {
    const id = choices.comfyNodeId
    const workflowId = workflowIdentity(config.comfyuiParams.workflowJson)
    if (!id || !workflowId || !branchComfyInputs(config).some(input => input.nodeId === id)) {
      throw new Error(t('请为待编辑成片选择有效的 ComfyUI 图片节点。'))
    }
    const cp = options.parameters?.comfyui
    if (!cp) throw new Error(t('请为待编辑成片选择有效的 ComfyUI 图片节点。'))
    for (const slot of ['portraitNodeId','costumeNodeId','poseNodeId','stitchedNodeId'] as const) {
      if (cp[slot] === id) cp[slot] = 'none'
    }
    recipe.workflowImages = { ...(recipe.workflowImagesIdentity === workflowId ? recipe.workflowImages : {}), [id]: ref }
    recipe.workflowImagesIdentity = workflowId
    recipe.editBranch = { ...provenance, target: 'workflow', nodeId: id, workflowId }
  } else {
    recipe.workflowImages = {}
    recipe.workflowImagesIdentity = undefined
    recipe.extraImages = [ref, ...(recipe.extraImages || [])]
    recipe.editBranch = { ...provenance, target: 'extra' }
  }
  return { recipe, prompt: '', options }
}


export function makeMaskedEditBranch(item: GenerationHistoryItem, current: ApiConfig, input: MaskedEditInput, safe: boolean, referenceId: string, prompt?: string, guideRequired = false): StudioDraft {
  if (safe && historyMediaStatus(item) === 'restricted') throw new Error(t('安全模式下不能用该成片创建编辑分支。'))
  if (!editableRasterHref(item.imageUrl)) throw new Error(t('找不到可编辑的本地成片，请先将它保存到本机。'))
  if (outputIsPrivate(item)) throw new Error(t('私密成片不能发送到 RunningHub；未上传或提交。'))
  const provider = input.cloudProvider
  if (!isRunningHubProvider(provider) || !current.providers[provider].apiKey.trim()) {
    throw new Error(t('请先配置所选 RunningHub 地区的 API Key。'))
  }
  try { inpaintGeometry(input.width, input.height) }
  catch { throw new Error(t('局部修图尺寸或参数无效。')) }
  if (!input.maskPng.startsWith('data:image/png;base64,') || input.maskPng.length > 20 * 1024 * 1024) throw new Error(t('没有可用的局部修图蒙版。'))
  if (input.template !== undefined && !INPAINT_TEMPLATES_ENABLED) throw new Error(t('该模板尚未开放。可从原成片重新创建自由蒙版草稿。'))
  if(input.targetColor!==undefined&&(!input.template||!isRetouchColor(input.targetColor)))throw new Error(t('目标颜色须为有效的 6 位十六进制颜色。'))
  if (input.template !== undefined && (!isInpaintTemplate(input.template) || !prompt?.trim() || prompt.trim().length > INPAINT_TEMPLATE_PROMPT_LIMIT)) {
    throw new Error(t('请用不超过 320 字描述模板要修改的背景或服装。'))
  }
  const options = editorOptions({ ...current, activeProvider: provider, sendStitchedSheet: false }, true)
  const recipe: RecipeState = { portrait: null, pose: null, costume: null,
    extraImages: [{ id: referenceId, name: t('待编辑成片'), url: item.imageUrl }],
    editBranch: { ...(input.surveyStamp?{surveyStamp:input.surveyStamp}:{}), maskPng: input.maskPng, width: input.width, height: input.height, template: input.template, targetColor: input.targetColor,
      cloudProvider: provider, target: 'mask', parentId: item.id, referenceId, restricted: historyMediaStatus(item) === 'restricted',
      ...(guideRequired ? { guideRequired: true } : {}) },
  }
  return { options, recipe, prompt: prompt ?? '' }
}
