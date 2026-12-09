import { t } from '@/i18n'
import { comfyPromptField, comfyTextOnlyIssue } from './comfyInputMode'
import { getWorkflowImages, parseParameterWorkflow, workflowIdentity, type ComfyObjectInfo } from './comfyWorkflowParameters'
import { loopbackInpaintBase } from './localInpaintRaster'
import type { ApiConfig, ComfyUiParams, ExtraReferenceImage, RecipeState } from '@/types/gallery'

export const COMFY_PROFILES_KEY = 't8_comfy_workflow_profiles_v1'
export const COMFY_STASH_KEY = 't8_comfy_workflow_references_v1'
export const COMFY_PROFILE_LIMIT = 24
const MAX_PROFILE_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_BYTES = 12 * 1024 * 1024
const MAX_STASH_BYTES = 48 * 1024 * 1024
export type ComfyProfileSource = 'bundled' | 'local-import' | 'local-derived'
export type ComfyProfileAudit = { at: number; status: 'passed' | 'blocked'; paramsKey: string; faults: number; warnings: number }
export type WorkflowProfile = {
  id: string; name: string; source: ComfyProfileSource; savedAt: number; revision: number;
  rawSha256: string; params: ComfyUiParams; localOnly?: true; origin?: string;
  audit?: ComfyProfileAudit
}
export interface WorkflowStash { workflowId: string; images: Record<string, ExtraReferenceImage> }

const mappedKeys = ['portraitNodeId','costumeNodeId','poseNodeId','stitchedNodeId'] as const
const preset = new Set<ComfyUiParams['workflowPreset']>(['qwen2509_3img','qwen2509_2img','qwen21_3img','qwen21_2img','custom'])
const providerFreeGraphField = /^(?:api[_ -]?key|access[_ -]?token|client[_ -]?secret|session[_ -]?token|authorization|password|cookie|private[_ -]?key|bearer)$/i

export function graphContainsCredentials(value: unknown): boolean {
  if (typeof value === 'string') {
    return /(?:https?:\/\/[^\s/:]+:[^\s/@]+@|[?&](?:api[-_]?key|(?:access[_-]?)?token|signature|credential|sig|x-amz-signature)=[^\s&]+|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk-(?:proj-)?[a-z\d_-]{16,}|gh[pousr]_[a-z\d_]{16,})\b|(?:bearer\s+)[a-z\d_.=-]{16,})/i.test(value)
  }
  if (Array.isArray(value)) return value.some(graphContainsCredentials)
  if (!value || typeof value !== 'object') return false
  return Object.entries(value).some(([key, item]) => (providerFreeGraphField.test(key)
    && (typeof item !== 'string' ? Boolean(item) : Boolean(item.trim()))) || graphContainsCredentials(item))
}

export function profileParams(params: ComfyUiParams): ComfyUiParams {
  return {
    inputMode: params.inputMode === 't2i' ? 't2i' : 'i2i',
    workflowPreset: preset.has(params.workflowPreset) ? params.workflowPreset : 'custom',
    workflowJson: params.workflowJson,
    promptNodeId: params.promptNodeId || 'none',
    portraitNodeId: params.portraitNodeId || 'none',
    costumeNodeId: params.costumeNodeId || 'none',
    poseNodeId: params.poseNodeId || 'none',
    stitchedNodeId: params.stitchedNodeId || 'none',
    randomizeSeed: params.randomizeSeed === true,
    timeoutSec: Math.min(7200, Math.max(60, Number(params.timeoutSec) || 600)),
    configVersion: params.configVersion,
    ...(params.parameterOverrides && params.parameterOverrides.workflowId === workflowIdentity(params.workflowJson)
      ? { parameterOverrides: structuredClone(params.parameterOverrides) } : {}),
  }
}

export function profileParamsKey(params: ComfyUiParams) {
  const { workflowJson, ...rest } = profileParams(params)
  const ids = workflowIdentity(workflowJson)
  return JSON.stringify([ids, rest])
}

export function workflowDependencies(params: ComfyUiParams) {
  const graph = parseParameterWorkflow(params.workflowJson) || {}
  const overrideValues = params.parameterOverrides?.workflowId === workflowIdentity(params.workflowJson) ? params.parameterOverrides?.values : undefined
  const names = /^(?:unet_name|vae_name|ckpt_name|clip_name\d*|lora_name|control_net_name|model_name|text_encoder_name|upscale_model)\b/
  return Object.entries(graph).flatMap(([nodeId,node]) => Object.entries(node.inputs).flatMap(([field, value]) => {
    if (!names.test(field) || typeof value !== 'string' || !value.trim()) return []
    const tweak = overrideValues?.[nodeId]
    const effective = typeof tweak?.[field] === 'string' ? tweak[field] as string : value
    const strength = (key: string) => typeof tweak?.[key] === 'number' ? tweak[key] as number
      : typeof node.inputs[key] === 'number' ? node.inputs[key] as number : undefined
    return [{ nodeId, classType: node.class_type, field, value: effective, modelStrength: strength('strength_model'), clipStrength: strength('strength_clip') }]
  }))
}

export function profileGraphIssue(params: ComfyUiParams, schemas?: ComfyObjectInfo): string | undefined {
  const graph = parseParameterWorkflow(params.workflowJson)
  if (!graph) return t('配置只接受有效的 API 工作流 JSON，不接受普通画布格式。')
  if (params.inputMode === 't2i') {
    return comfyTextOnlyIssue({ ...params, workflowPreset: 'custom' }, { portrait:null, costume:null, pose:null }, 'preflight', schemas)
  }
  if (!Object.hasOwn(graph, params.promptNodeId) || !comfyPromptField(graph[params.promptNodeId])) return t('工作流配置缺少可写入的提示词节点。')
  const imageIds = new Set([...getWorkflowImages(params.workflowJson, [], schemas).map(node => node.nodeId),
    ...Object.entries(graph).filter(([,node]) => typeof node.inputs.image === 'string').map(([id]) => id)])
  if (!imageIds.size) return t('此工作流没有图片输入，不能保存为图生图配置。')
  const mapped = mappedKeys.map(key => params[key]).filter(id => id && id !== 'none')
  if (mapped.some(id => !imageIds.has(id)) || new Set(mapped).size !== mapped.length) return t('工作流图片绑定无效或有重叠，请重新选择节点。')
  const values = new Map<string, number>()
  const reverse = new Map<string, string[]>()
  for (const [id,node] of Object.entries(graph)) {
    values.set(id,0)
    for (const value of Object.values(node.inputs)) {
      if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string' || !Number.isInteger(value[1])) continue
      const [parent, output] = value as [string,number]
      if (output < 0 || !Object.hasOwn(graph,parent)) return t('工作流配置存在无效连线。')
      if (schemas?.[graph[parent].class_type]?.output && output >= schemas[graph[parent].class_type].output!.length) return t('工作流配置存在无效连线。')
      values.set(id,(values.get(id) ?? 0)+1)
      reverse.set(parent,[...(reverse.get(parent) || []),id])
    }
  }
  const ready=[...values].filter(([,n])=>n===0).map(([id])=>id)
  for (let i=0;i<ready.length;i++) for (const id of reverse.get(ready[i]) || []) {
    const next=(values.get(id) ?? 0)-1; values.set(id,next)
    if (next===0) ready.push(id)
  }
  return ready.length === values.size ? undefined : t('工作流配置存在循环连线。')
}

export function normalizeWorkflowProfileName(raw: string) {
  return raw.trim().replace(/[\s\u0000-\u001f]+/g,' ').slice(0,52)
}
export async function makeWorkflowProfile(params: ComfyUiParams, spec: { id: string; name: string; source: ComfyProfileSource; at: number; localOnly?: true; origin?: string }): Promise<WorkflowProfile> {
  const safe = profileParams(params)
  const name = normalizeWorkflowProfileName(spec.name)
  if (!name) throw new Error(t('请输入工作流配置名称。'))
  const graph = parseParameterWorkflow(safe.workflowJson)
  if (graphContainsCredentials(graph) || graphContainsCredentials(safe.parameterOverrides)) {
    throw new Error(t('工作流含疑似密钥或带签名的链接；请移除后再保存为配置。'))
  }
  const issue = profileGraphIssue(safe)
  if (issue) throw new Error(issue)
  if (safe.workflowJson.length + JSON.stringify(safe.parameterOverrides ?? {}).length > MAX_PROFILE_BYTES) throw new Error(t('此工作流超过本地配置容量限制。'))
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(safe.workflowJson))
  return { id: spec.id, name, source:spec.source, savedAt:spec.at, revision:1,
    rawSha256:[...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2,'0')).join(''), params:safe,
    ...(spec.localOnly === true ? {localOnly:true} : {}), ...(spec.origin && !graphContainsCredentials(spec.origin) ? {origin:spec.origin.slice(0,220)} : {}) }
}

export function saveWorkflowProfile(rows: readonly WorkflowProfile[], profile: WorkflowProfile) {
  if (rows.some(row => row.name.toLocaleLowerCase() === profile.name.toLocaleLowerCase())) throw new Error(t('已存在同名工作流配置，请用不同名称保存。'))
  const next = [...rows,profile]
  if (next.length > COMFY_PROFILE_LIMIT || JSON.stringify(next).length > MAX_TOTAL_BYTES) throw new Error(t('此工作流超过本地配置容量限制。'))
  return next
}

export function switchWorkflowReferences(recipe: RecipeState, before: ComfyUiParams, after: ComfyUiParams, existing: readonly WorkflowStash[]) {
  const prev = workflowIdentity(before.workflowJson)
  const next = workflowIdentity(after.workflowJson)
  const bindings = (params: ComfyUiParams, identity: string) => identity ? identity + ':' + mappedKeys.map(key=>params[key] || 'none').join(',') : ''
  const previousKey = bindings(before,prev)
  const nextKey = bindings(after,next)
  if (previousKey === nextKey) return { recipe, stashed: [...existing] }
  if (recipe.editBranch?.target === 'workflow' || recipe.editBranch?.target === 'mask') {
    throw new Error(t('请先退出当前成片编辑分支，再切换工作流配置。'))
  }
  if (!next) throw new Error(t('配置只接受有效的 API 工作流 JSON，不接受普通画布格式。'))
  const restored = existing.find(row => row.workflowId === nextKey)
  const stashed = existing.filter(row => row.workflowId !== previousKey && row.workflowId !== nextKey)
  const images = recipe.workflowImages
  if (prev && recipe.workflowImagesIdentity === prev && images && Object.keys(images).length) stashed.push({ workflowId:previousKey, images })
  const shared = next===prev ? Object.fromEntries(Object.entries(images || {}).filter(([id])=>!mappedKeys.some(key=>after[key]===id))) : {}
  const size = stashed.reduce((sum,row) => sum + Object.values(row.images).reduce((n,img) => n+(img.url?.length || 0),0),0)
  // Don't silently evict another project's references to make a switch succeed.
  if (stashed.length > COMFY_PROFILE_LIMIT || size > MAX_STASH_BYTES) throw new Error(t('工作流参考缓存已满；请先保存或清理当前参考图。'))
  return { recipe: { ...recipe, workflowImagesIdentity:next, workflowImages:restored?.images || shared }, stashed }
}

export type ComfyProfilePermit = { stateKey:string; base:string; secret:string }
export function makeComfyProfilePermit(config: ApiConfig): ComfyProfilePermit {
  return { stateKey: JSON.stringify([config.comfyuiParams.profileId,config.comfyuiParams.profileLocalOnly === true,profileParamsKey(config.comfyuiParams)]),
    base: config.providers.comfyui.baseUrl.trim().replace(/\/+$/,''), secret:config.providers.comfyui.apiKey.trim() }
}
export function comfyProfileReady(config: ApiConfig, permit?: ComfyProfilePermit) {
  if (config.activeProvider !== 'comfyui' || !config.comfyuiParams.profileId) return true
  if (!permit) return false
  const current=makeComfyProfilePermit(config)
  return current.stateKey===permit.stateKey && current.base===permit.base && current.secret===permit.secret
}
export function profileLocalBase(config: ApiConfig, origin: string) {
  return loopbackInpaintBase(config.providers.comfyui.baseUrl,origin)
}
