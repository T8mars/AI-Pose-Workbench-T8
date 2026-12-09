import { t } from '@/i18n'
import { parseParameterWorkflow, validateReferenceCombinations, workflowIdentity, type ComfyObjectInfo, type ParameterNode } from '@/lib/comfyWorkflowParameters'
import type { ComfyUiParams, RecipeState } from '@/types/gallery'

export function comfyPromptField(node?: ParameterNode) {
  if (!node) return undefined
  const hidden = node._meta?.studio?.hiddenInputs
  return ['prompt', 'text', 'string', 'positive'].find((field) =>
    typeof node.inputs[field] === 'string' && !(Array.isArray(hidden) && hidden.includes(field)),
  )
}

/** Validates the explicit T2I route. It is not a security sandbox for custom ComfyUI nodes. */
export function comfyTextOnlyIssue(params: ComfyUiParams, recipe: RecipeState, prompt: string, schemas?: ComfyObjectInfo) {
  if (params.inputMode !== 't2i') return undefined
  const graph = parseParameterWorkflow(params.workflowJson)
  if (params.workflowPreset !== 'custom' || !graph) return t('纯文生图需要导入有效的 ComfyUI API 工作流。')
  const mappings = [params.portraitNodeId, params.costumeNodeId, params.poseNodeId, params.stitchedNodeId]
  const hasReference = recipe.portrait || recipe.costume || recipe.pose || recipe.extraImages?.some((img) => img.url)
    || (recipe.workflowImagesIdentity === workflowIdentity(params.workflowJson)
      && Object.values(recipe.workflowImages || {}).some((img) => img.url))
  if (hasReference) return t('纯文生图不会使用参考图。请移除参考图，或切换到图生图。')
  if (mappings.some((id) => id && id !== 'none')) return t('纯文生图不能映射参考图节点。请清除图片映射。')
  for (const node of Object.values(graph)) {
    const schema = schemas?.[node.class_type]?.input
    const inputSpecs = [...Object.values(schema?.required || {}), ...Object.values(schema?.optional || {})]
    if (/^(Load|Read|Fetch).*(Image|Mask|Video)/i.test(node.class_type)
      || Object.entries(node.inputs).some(([field, value]) =>
        typeof value === 'string' && /^(image|mask|image_url|mask_url|image_path|mask_path|input_image|input_mask)$/i.test(field))
      || inputSpecs.some((spec) => Array.isArray(spec) && spec[1]?.image_upload === true)) {
      return t('此工作流包含图像或蒙版输入，不能按纯文生图提交。')
    }
  }
  const pending = new Map<string, number>()
  const dependents = new Map<string, string[]>()
  for (const [id, node] of Object.entries(graph)) {
    if (!node.class_type.trim()) return t('纯文生图的工作流节点无效。')
    pending.set(id, 0)
    for (const value of Object.values(node.inputs)) {
      if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' || !Number.isInteger(value[1])) continue
      const [source, index] = value as [string, number]
      if (index < 0 || !Object.hasOwn(graph, source)) return t('纯文生图的工作流包含无效连线。')
      const outputs = schemas?.[graph[source].class_type]?.output
      if (outputs && index >= outputs.length) return t('纯文生图的工作流包含无效连线。')
      pending.set(id, (pending.get(id) ?? 0) + 1)
      const list = dependents.get(source) ?? []
      list.push(id)
      dependents.set(source, list)
    }
  }
  const ready = [...pending].filter(([, count]) => count === 0).map(([id]) => id)
  for (let i = 0; i < ready.length; i++) {
    for (const target of dependents.get(ready[i]) ?? []) {
      const count = pending.get(target)! - 1
      pending.set(target, count)
      if (count === 0) ready.push(target)
    }
  }
  if (ready.length !== pending.size) return t('纯文生图的工作流存在循环连线。')
  if (!Object.hasOwn(graph, params.promptNodeId) || !comfyPromptField(graph[params.promptNodeId])) return t('请选择纯文生图的提示词节点。')
  if (!prompt.trim()) return t('请填写纯文生图的提示词。')
  return validateReferenceCombinations(params.workflowJson, []) ?? undefined
}
