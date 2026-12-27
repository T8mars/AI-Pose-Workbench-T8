import { purposeIssue } from './extraPurpose'
import { t } from '@/i18n'
import { independentReferences, requestReferencePlan, type RequestReference } from './requestReferences'
import type { ReferenceKind } from './recipeImages'
import type { ApiConfig, RecipeState } from '@/types/gallery'

export const REFERENCE_ROLE_LABELS = { portrait: '人像', costume: '服装', pose: '姿势' } as const
export const REFERENCE_ROLES = Object.keys(REFERENCE_ROLE_LABELS) as ReferenceKind[]
const rolePattern = /\[\[ref:(portrait|costume|pose)\]\]/g
export function referenceRoleToken(role: ReferenceKind) { return '[[ref:' + role + ']]' }

/** Clicking inside an existing marker must not split it into two unusable fragments. */
export function insertReferenceToken(prompt: string, role: ReferenceKind, start: number, end: number) {
  return insertPromptToken(prompt, referenceRoleToken(role), start, end)
}

export function insertPromptToken(prompt: string, token: string, start: number, end: number) {
  for (const match of prompt.matchAll(/\[\[ref:(?:portrait|costume|pose)\]\]|\{\{[^{}\r\n]+\}\}/g)) {
    const right = match.index + match[0].length
    if (start === end && match.index < start && start < right) {
      start = end = right
      break
    }
    if (match.index < start && start < right) start = match.index
    if (match.index < end && end < right) end = right
  }
  return { text: prompt.slice(0, start) + token + prompt.slice(end), caret: start + token.length }
}

type RoleProjection = {
  index?: number
  nodeId?: string
}
export type ReferenceRoleProblem = { role: ReferenceKind; reason: 'missing' | 'unmapped' | 'unsupported' }
type RoleOptions = { refs?: RequestReference[]; workflowJson?: string }
const liveNode = (node: string) => Boolean(node && node !== 'none')

function sendsReferenceSheet(config: ApiConfig) {
  return config.sendStitchedSheet && ['gpt','gemini','doubao','seedance'].includes(config.activeProvider)
}

export function needsCanvasReferences(config: ApiConfig) {
  const provider = config.activeProvider
  return ['gpt','gemini','qwen','doubao'].includes(provider) && (
    config.imagePassMode === 'base64' || sendsReferenceSheet(config) ||
    (provider === 'gpt' && config.gptParams.endpointMode === 'images_edits') ||
    (provider === 'gemini' && config.geminiParams.endpointMode === 'native'))
}

export function channelReferencePlan(config: ApiConfig, recipe: RecipeState) {
  const provider = config.activeProvider
  if (provider === 'comfyui') return []
  if (provider === 'pixai') return requestReferencePlan({ ...recipe, extraImages: [] }, false)
  // The native Qwen route sends its individual content entries, not the optional sheet.
  return requestReferencePlan(recipe, sendsReferenceSheet(config))
}

function comfyRoleIndex(json: string, promptNodeId: string, loadImageId: string) {
  try {
    const graph = JSON.parse(json) as Record<string, {class_type?: string; inputs?: Record<string, unknown>}>
    const encoder = graph[promptNodeId]
    const image = graph[loadImageId]
    if (!encoder?.inputs || typeof encoder.inputs.prompt !== 'string' || typeof image?.inputs?.image !== 'string') return undefined
    const fields = encoder.class_type === 'TextEncodeQwenImage21' ? /^images\.image_([1-9][0-9]?)$/
      : encoder.class_type === 'TextEncodeQwenImageEditPlus' ? /^image([1-9][0-9]?)$/ : undefined
    if (!fields) return undefined
    const ordinals = Object.entries(encoder.inputs).flatMap(([field, link]) => {
      const matched = fields.exec(field)
      return matched && Array.isArray(link) && String(link[0]) === loadImageId && link[1] === 0 ? [Number(matched[1])] : []
    })
    return ordinals.length === 1 ? ordinals[0] : undefined
  } catch { return undefined }
}

export function projectReferenceRoles(config: ApiConfig, recipe: RecipeState, options: RoleOptions = {}) {
  const refs = options.refs ?? channelReferencePlan(config, recipe)
  const roles: Partial<Record<ReferenceKind, RoleProjection>> = {}
  if (config.activeProvider === 'comfyui') {
    if (config.comfyuiParams.inputMode === 't2i' || recipe.editBranch?.target === 'mask') return roles
    const { portraitNodeId, costumeNodeId, poseNodeId, promptNodeId, workflowJson, stitchedNodeId } = config.comfyuiParams
    const slots = { portrait: portraitNodeId, costume: costumeNodeId, pose: poseNodeId }
    const inputs = independentReferences(recipe)
    for (const role of REFERENCE_ROLES) {
      const nodeId = slots[role]
      if (!inputs.some(ref => ref.kind === role) || !liveNode(nodeId)) continue
      const ambiguous = REFERENCE_ROLES.some(other => other !== role && slots[other] === nodeId) || stitchedNodeId === nodeId
      roles[role] = { nodeId, index: ambiguous ? undefined : comfyRoleIndex(options.workflowJson ?? workflowJson, promptNodeId, nodeId) }
    }
  } else return numberedRoles(refs)
  return roles
}

function numberedRoles(refs: RequestReference[]) {
  const roles: Partial<Record<ReferenceKind, RoleProjection>> = {}
  refs.forEach((ref, i) => {
    if (ref.kind === 'portrait' || ref.kind === 'costume' || ref.kind === 'pose') roles[ref.kind] = { index: i + 1 }
  })
  return roles
}

export function renderReferencePrompt(config: ApiConfig, recipe: RecipeState, prompt: string, options: RoleOptions = {}) {
  return renderWithProjection(recipe, prompt, projectReferenceRoles(config, recipe, options),
    config.activeProvider === 'seedance' && config.providers.seedance.model === 'minimax-h3-image')
}

function renderWithProjection(recipe: RecipeState, prompt: string, projection: Partial<Record<ReferenceKind, RoleProjection>>, pictureTags = false) {
  const problems: ReferenceRoleProblem[] = []
  const resolve = (token: string, role: ReferenceKind) => {
    const binding = projection[role]
    if (binding?.index) return pictureTags
      ? '<Picture ' + binding.index + '>' : '图' + binding.index
    if (!problems.some(problem => problem.role === role)) problems.push({
      role, reason: !recipe[role] ? 'missing' : binding?.nodeId ? 'unsupported' : 'unmapped',
    })
    return token
  }
  const text = prompt.replace(rolePattern, resolve)
  return { text, problems, projection }
}

export function referenceRoleError({role,reason}: ReferenceRoleProblem) {
  const label = t(REFERENCE_ROLE_LABELS[role])
  return reason === 'missing' ? t('引用缺少「{label}」参考图；未提交。', {label})
    : reason === 'unmapped' ? t('当前渠道没有独立发送「{label}」参考图；未提交。', {label})
    : t('无法核实此 ComfyUI 工作流的「{label}」图号；请使用明确的多图编码端口，或改写为自然语言。', {label})
}

export function numberedReferencePromptForRequest(recipe: RecipeState, prompt: string, refs: RequestReference[]) {
  const purpose=purposeIssue(recipe,{activeProvider:'runninghub-cn'},prompt)
  if(purpose)throw Error(t(purpose))
  return validatedPrompt(renderWithProjection(recipe, prompt, numberedRoles(refs)))
}

function validatedPrompt(rendered: ReturnType<typeof renderWithProjection>) {
  if (rendered.problems.length) throw new Error(referenceRoleError(rendered.problems[0]))
  return rendered.text
}

export function referencePromptForRequest(config: ApiConfig, recipe: RecipeState, prompt: string, options: RoleOptions = {}) {
  return validatedPrompt(renderReferencePrompt(config, recipe, prompt, options))
}

/** Distinguish missing source and deliberately sheet-only references from silently skipped inputs. */
export function referenceDeliveryIssue(config: ApiConfig, recipe: RecipeState,prompt?:string) {
  if (recipe.editBranch?.target === 'mask') return undefined
  const purpose=purposeIssue(recipe,config,prompt)
  if(purpose)return purpose
  const rows = independentReferences(recipe)
  for (const role of REFERENCE_ROLES) {
    if (recipe[role] && !rows.some(ref => ref.kind === role)) return t('「{label}」缺少图片文件；请重新选择或上传。', {label:t(REFERENCE_ROLE_LABELS[role])})
  }
  if (config.activeProvider === 'comfyui' && config.comfyuiParams.inputMode !== 't2i') {
    const cp = config.comfyuiParams
    const main = [cp.portraitNodeId, cp.costumeNodeId, cp.poseNodeId].filter(liveNode)
    if (new Set(main).size !== main.length || (liveNode(cp.stitchedNodeId) && main.includes(cp.stitchedNodeId))) return 'ComfyUI 参考槽不能共用同一个图片节点。'
    if (!liveNode(cp.stitchedNodeId)) {
      const bindings = { portrait: cp.portraitNodeId, costume: cp.costumeNodeId, pose: cp.poseNodeId }
      for (const role of REFERENCE_ROLES) {
        if (recipe[role] && !liveNode(bindings[role])) return t('「{label}」未绑定 ComfyUI 图片节点；请绑定或移除该参考图。', {label:t(REFERENCE_ROLE_LABELS[role])})
      }
      if (recipe.extraImages?.length) return 'ComfyUI 不会发送普通附加图；请绑定工作流图片节点、发送拼图或移除附加图。'
    }
  }
  if (config.activeProvider === 'pixai' && (!recipe.portrait || !recipe.costume || !recipe.pose)) return '请补齐人像、服装、姿势三张参考图。'
  if (recipe.extraImages?.some(ref => !ref.url)) return '附加参考缺少图片；请重新上传或移除。'
  return undefined
}

export const STUDIO_IMAGE_MAX_SIDE = 1024
export const PIXAI_IMAGE_MAX_SIDE = 3999
export function fittedReferenceSize(width: number, height: number, limit: number, round: typeof Math.round = Math.round) {
  if (!width || !height) return { width: 0, height: 0 }
  const scale = Math.min(1, limit / Math.max(width, height))
  return { width: Math.max(1, round(width * scale)), height: Math.max(1, round(height * scale)) }
}

export function referenceResize(config: ApiConfig, source: string, width: number, height: number) {
  const provider = config.activeProvider
  if (provider === 'pixai') return fittedReferenceSize(width,height,PIXAI_IMAGE_MAX_SIDE,Math.floor)
  return needsCanvasReferences(config) && !/^data:image\//i.test(source) ? fittedReferenceSize(width,height,STUDIO_IMAGE_MAX_SIDE) : { width,height }
}
