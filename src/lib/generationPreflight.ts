import { settingIssue } from './characterCatalog'
import { skippedPose } from './poseSkips'
import { localLoraRecipeIssue } from '@/lib/comfyLocalLora'
import { editBranchIssue } from '@/lib/editBranch'
import { comfyTextOnlyIssue } from '@/lib/comfyInputMode'
import { isRunningHubProvider, RUNNINGHUB_APPS, RUNNINGHUB_MASK_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { isBatchProvider } from '@/lib/seedanceBatch'
import { channelReferencePlan, referenceDeliveryIssue, referenceRoleError, renderReferencePrompt } from '@/lib/referenceRoles'
import { independentReferences } from '@/lib/requestReferences'
import { seedanceModel, seedanceParamsFor, seedancePayload } from '@/services/seedanceModels'
import type { ApiConfig, RecipeState } from '@/types/gallery'

export function generationPreflight(
  config: ApiConfig, recipe: RecipeState, prompt: string, batchCount: number,
  workflow?: { count: number; invalid?: boolean },
  { requireKey = true } = {},
) {
  const provider = config.activeProvider
  const endpoint = config.providers[provider]
  const model = endpoint.model === 'custom' ? endpoint.customModel.trim() : endpoint.model
  const hub = isRunningHubProvider(provider) ? RUNNINGHUB_APPS[provider] : undefined
  const baseCount = independentReferences(recipe).length
  const referencePlan = channelReferencePlan(config, recipe)
  let references = provider === 'comfyui' ? workflow?.count ?? 0 : referencePlan.length
  const resolved = renderReferencePrompt(config, recipe, prompt, { refs: referencePlan })
  let size = hub ? '由应用决定' : provider === 'comfyui' ? '由工作流决定' : '由模型决定'
  let issue: string | undefined = skippedPose(recipe.pose) ? '此视角已跳过，请换一个或在动作姿势库中恢复。' : requireKey && provider !== 'comfyui' && !endpoint.apiKey.trim() ? '请先配置当前渠道的 API Key。' : undefined
  const block = (message: string) => { issue ??= message }

  const setting = settingIssue(recipe, provider, config.sendStitchedSheet)
  if (setting) block(setting)
  const deliveryIssue = referenceDeliveryIssue(config, recipe,prompt)
  if (recipe.editBranch?.target !== 'mask' && resolved.problems.length) block(referenceRoleError(resolved.problems[0]))
  if (deliveryIssue) block(deliveryIssue)

  const branchIssue = editBranchIssue(recipe, config, prompt)
  if (branchIssue) block(branchIssue)
  if (recipe.editBranch?.target !== 'mask') {
    const localIssue = localLoraRecipeIssue(config,recipe,typeof window!=='undefined' ? window.location.origin : '')
    if (localIssue) block(localIssue)
  }

  if (recipe.editBranch?.target === 'mask') {
    return { model: RUNNINGHUB_MASK_MODEL_NAME, size: recipe.editBranch.width + ' × ' + recipe.editBranch.height, references: recipe.editBranch.guideRequired ? 3 : 2, submissions: 1, issue }
  }

  if (hub) {
    if (!prompt.trim() || baseCount === 0) block('请提供编辑提示词和至少一张参考图。')
  } else if (provider === 'seedance') {
    const entry = seedanceModel(model)
    if (!entry) block('请选择受支持的模型。')
    else {
      const params = config.seedanceParams[model]
      const usesRatio = seedanceParamsFor(entry, params).resolution !== 'custom' && !(entry.family === 'mai27' && references)
      if (usesRatio && params?.ratio && entry.ratios && !entry.ratios.includes(params.ratio)) {
        block('当前模型不支持已保存的输出比例，请重新选择。')
      }
      try {
        const request = seedancePayload(entry, resolved.text, Array<string>(references).fill('pending'), params)
        const metadata = request.metadata as Record<string, unknown> | undefined
        const width = request.width ?? metadata?.width
        const height = request.height ?? metadata?.height
        const ratio = request.aspect_ratio ?? request.size ?? metadata?.ratio
        if (typeof width === 'number' && typeof height === 'number') size = `${width} × ${height}`
        else if (typeof ratio === 'string' && ratio !== 'auto') size = ratio
        else if (entry.family === 'mai27' && references) size = '沿用参考图尺寸'
      } catch (failure) {
        // seedancePayload is a pure local validator; these messages never contain user input.
        block(failure instanceof Error ? failure.message : '请检查生成参数。')
      }
    }
  } else if (provider === 'comfyui') {
    if (workflow?.invalid) block('请导入有效的 ComfyUI 工作流。')
    if (config.comfyuiParams.inputMode === 't2i') {
      references = 0
      const textOnlyIssue = comfyTextOnlyIssue(config.comfyuiParams, recipe, prompt)
      if (textOnlyIssue) block(textOnlyIssue)
    } else if (!baseCount && !references) block('请先选择或上传至少 1 张参考图')
  } else {
    if (!model) block('请选择或填写有效的模型名称')
    if (!baseCount) block('请先选择或上传至少 1 张参考图')
    if (provider === 'pixai') {
      if (recipe.extraImages?.length) block('PixAI 仅支持三张独立参考图，请移除附加图。')
      size = config.pixaiParams.aspectRatio
    } else if (provider === 'gemini') size = config.geminiParams.aspectRatio
    else if (provider === 'gpt' && config.gptParams.size !== 'auto' &&
      ['images_edits_json', 'images_edits', 'responses'].includes(config.gptParams.endpointMode)) size = config.gptParams.size
    else if (provider === 'qwen') size = config.qwenParams.size
    else if (provider === 'doubao') size = config.doubaoParams.size
  }
  return { model, size, references, submissions: isBatchProvider(provider) ? batchCount : 1, issue }
}
