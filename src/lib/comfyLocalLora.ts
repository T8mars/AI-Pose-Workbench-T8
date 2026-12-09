import { t } from '@/i18n'
import { editableRasterHref } from './localInpaintBrowser'
import { referenceImageUrl, poseImagePath } from './recipeImages'
import { parseParameterWorkflow, workflowIdentity, type ParameterWorkflow } from './comfyWorkflowParameters'
import { profileGraphIssue, profileLocalBase, profileParams } from './comfyWorkflowProfiles'
import type { ApiConfig, ComfyUiParams, RecipeState } from '@/types/gallery'

export const DEFAULT_LOCAL_LORA_STRENGTH=0.8
const localNodes = new Set(['LoadImage','UNETLoader','CLIPLoader','VAELoader','TextEncodeQwenImage21','LoraLoaderModelOnly',
  'QwenImage21Cache','ModelSamplingAuraFlow','KSampler','VAEDecode','SaveImage','PreviewImage'])
function edge(value: unknown): [string,number] | undefined {
  return Array.isArray(value) && value.length===2 && typeof value[0]==='string' && Number.isInteger(value[1]) ? value as [string,number] : undefined
}

function samplePath(graph: ParameterWorkflow, node: string) {
  const sample=graph[node]
  if (sample?.class_type!=='KSampler') return undefined
  const positive = edge(sample.inputs.positive)
  const encoder = positive && graph[positive[0]]
  if (encoder?.class_type!=='TextEncodeQwenImage21') return undefined
  const usesImage = Object.entries(encoder.inputs).some(([field,value]) => {
    const ref = edge(value)
    return /^images\.image_\d+$/.test(field) && Boolean(ref && ref[1]===0 && graph[ref[0]]?.class_type==='LoadImage')
  })
  if (!usesImage) return undefined
  const path = new Set<string>()
  const adapters: string[] = []
  let link = edge(sample.inputs.model)
  while (link && link[1]===0) {
    const id=link[0]
    if (!Object.hasOwn(graph,id) || path.has(id)) return undefined
    path.add(id)
    const current=graph[id]
    if (current.class_type==='UNETLoader') {
      if (typeof current.inputs.unet_name!=='string' || !/(?:^|[\/_.-])qwen[ _-]+image[ _-]+2[._-]1(?=[\/_.-]|$)/i.test(current.inputs.unet_name)) return undefined
      return adapters.length<=1 ? { model:current.inputs.unet_name, existingAdapterId:adapters[0] } : undefined
    }
    if (current.class_type==='LoraLoaderModelOnly') adapters.push(id)
    else if (!['QwenImage21Cache','ModelSamplingAuraFlow'].includes(current.class_type)) return undefined
    link=edge(current.inputs.model)
  }
  return undefined
}

export function localLoraCandidates(params: ComfyUiParams) {
  const graph = parseParameterWorkflow(params.workflowJson)
  if (params.inputMode==='t2i' || !graph || Object.values(graph).some(node=>!localNodes.has(node.class_type)) || profileGraphIssue(params)) return []
  return Object.keys(graph).flatMap(id=>{
    const info=samplePath(graph,id)
    return info ? [{ id,...info }] : []
  })
}

function validAdapter(name: string) {
  return typeof name==='string' && /^[^<>:"|?*\u0000-\u001f]{1,200}\.(?:safetensors|pt)$/i.test(name)
    && !/^(?:\/|\\)|(?:^|[\/\\])\.\.(?:[\/\\]|$)/.test(name)
}

export async function deriveLocalLora(params: ComfyUiParams, selection: { id:string; name:string; strength:number; installed:string[] }) {
  const compatible=localLoraCandidates(params).find(item=>item.id===selection.id)
  const graph = parseParameterWorkflow(params.workflowJson)
  if (!compatible || !graph) throw new Error(t('需要兼容的 Qwen Image 2.1 图生图 API 工作流，不能用基础文生图替代。'))
  if (!validAdapter(selection.name) || !selection.installed.includes(selection.name) || !Number.isFinite(selection.strength)
      || selection.strength <= 0 || selection.strength > 2) throw new Error(t('请选择已经安装且你确认与底模兼容的 LoRA，强度需大于 0 且不超过 2。'))
  let id=compatible.existingAdapterId
  // Replacement must not silently change another sampler that reuses the same model path.
  if (id && localLoraCandidates(params).filter(candidate=>candidate.existingAdapterId===id).length>1) {
    throw new Error(t('这个 LoRA 被多个采样器共用，请复制单采样器工作流后再建立独立配置。'))
  }
  if (id) {
    graph[id].inputs.lora_name=selection.name
    graph[id].inputs.strength_model=selection.strength
  } else {
    let next=99
    while(Object.hasOwn(graph,String(next))) next++
    id=String(next)
    graph[id]={class_type:'LoraLoaderModelOnly',inputs:{model:graph[selection.id].inputs.model,lora_name:selection.name,strength_model:selection.strength}}
    graph[selection.id].inputs.model=[id,0]
  }
  const clean=profileParams(params)
  const originalOverrides=clean.parameterOverrides?.values
  const workflowJson=JSON.stringify(graph,null,2)+'\n'
  if (originalOverrides?.[id]) { delete originalOverrides[id].lora_name; delete originalOverrides[id].strength_model }
  const preservedOverrides=originalOverrides ? Object.fromEntries(Object.entries(originalOverrides).filter(([,value])=>Object.keys(value).length)) : undefined
  const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(params.workflowJson)))]
    .map(n=>n.toString(16).padStart(2,'0')).join('')
  return {
    params: { ...clean, workflowJson, workflowPreset:'custom' as const, inputMode:'i2i' as const,
      parameterOverrides:preservedOverrides && Object.keys(preservedOverrides).length ? { workflowId:workflowIdentity(workflowJson),values:preservedOverrides } : undefined },
    parentSha256:digest,change:compatible.existingAdapterId ? 'replace' as const : 'insert' as const,
    model:compatible.model,adapterNodeId:id,
  }
}

export function localLoraRecipeIssue(config: ApiConfig, recipe: RecipeState, pageOrigin: string) {
  if (config.activeProvider!=='comfyui' || !config.comfyuiParams.profileLocalOnly) return undefined
  const params=config.comfyuiParams
  if (!profileLocalBase(config,pageOrigin)) return t('此配置只允许明确端口的本机 ComfyUI。')
  if (!localLoraCandidates(params).some(item=>item.existingAdapterId)) return t('受保护的本机 LoRA 配置已变更或不兼容；未提交。')
  if (params.stitchedNodeId && params.stitchedNodeId!=='none') return t('本机 LoRA 配置不使用自动参考拼图，请直接绑定本地参考图。')
  const refs=[
    recipe.portrait && (recipe.portrait.原图 || recipe.portrait.缩略图),
    recipe.costume && (recipe.costume.预览图 || recipe.costume.原图 || recipe.costume.缩略图),
    recipe.pose && poseImagePath(recipe.pose),
    ...(recipe.extraImages || []).map(ref=>ref.url),
    ...(recipe.workflowImagesIdentity===workflowIdentity(params.workflowJson) ? Object.values(recipe.workflowImages || {}).map(ref=>ref.url) : []),
  ].filter(Boolean) as string[]
  if (refs.some(ref=>!editableRasterHref(referenceImageUrl(ref)))) return t('本机 LoRA 配置不读取公网参考图，请先保存到本机再上传。')
  return undefined
}
