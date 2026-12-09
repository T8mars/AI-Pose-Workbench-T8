import { applyWorkflowOverrides, getWorkflowControls, parseParameterWorkflow, validControlValue, workflowIdentity, type ComfyObjectInfo, type ParameterWorkflow } from './comfyWorkflowParameters'
import { comfyPromptField } from './comfyInputMode'
import { profileLocalBase } from './comfyWorkflowProfiles'
import { t } from '@/i18n'
import type { ApiConfig, ComfyTrialTrace, ComfyUiParams, GenerationHistoryItem, RecipeState, WorkflowScalar } from '@/types/gallery'

export type TrialControl = { nodeId: string; input: string }
export type TrialChoice = TrialControl & { a: WorkflowScalar; b: WorkflowScalar }
const controls = new Set(['strength_model','strength_clip','cfg','steps','denoise','scheduler','sampler_name'])
const seedKey = /^(?:seed|noise_seed|random_seed|rng_seed)$/i
const unsafeControl = /^(?:control_after_generate|seed_mode|seed_behavior)$/i

export function graphFixedSeeds(graph: ParameterWorkflow) {
  const seeds: ComfyTrialTrace['seeds'] = []
  for (const [nodeId,node] of Object.entries(graph)) {
    const localSeeds = Object.entries(node.inputs).filter(([input]) => seedKey.test(input))
    if (/random|sampler/i.test(node.class_type) && !localSeeds.length && !/^(?:KSamplerSelect|SamplerCustomAdvanced)$/.test(node.class_type)) return undefined
    if (Object.entries(node.inputs).some(([key,value]) => unsafeControl.test(key) && typeof value==='string' && /random|increment|decrement/i.test(value))) return undefined
    for (const [input,value] of localSeeds) {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return undefined
      seeds.push({ nodeId, input, value })
    }
  }
  return seeds.length ? seeds : undefined
}

function eligibleTrialNodes(graph: ParameterWorkflow) {
  // Ignore disconnected draft nodes: changing them is not an actual experiment.
  const live = new Set<string>()
  const queue = Object.keys(graph).filter(id => /^(SaveImage|PreviewImage)(?:$|[A-Z_])/.test(graph[id].class_type))
  while (queue.length) {
    const id = queue.pop()!
    if (live.has(id)) continue
    live.add(id)
    for (const value of Object.values(graph[id].inputs)) {
      if (Array.isArray(value) && value.length===2 && Object.hasOwn(graph,String(value[0])) && Number.isInteger(value[1])) queue.push(String(value[0]))
    }
  }
  return live
}

export function trialControls(cp: ComfyUiParams, schemas: ComfyObjectInfo) {
  const effective = applyWorkflowOverrides(cp.workflowJson, cp.parameterOverrides, schemas)
  const graph = parseParameterWorkflow(effective)
  if (!graph) return []
  const live = eligibleTrialNodes(graph)
  return getWorkflowControls(effective,schemas).filter(control =>
    controls.has(control.input) && live.has(control.nodeId) && (control.type==='number' || control.type==='enum'))
}

export function trialEnvironmentIssue(config: ApiConfig, recipe: RecipeState, origin: string) {
  if (config.activeProvider !== 'comfyui') return t('当前渠道未接入严格 A/B。即使有 Seed，也无法核对两次请求只改一个参数。')
  if (!profileLocalBase(config,origin)) return t('严格 A/B 只支持已明确端口的本机 ComfyUI。')
  if (recipe.editBranch?.target === 'mask') return t('局部修图分支不能直接进入严格 A/B。')
  const cp=config.comfyuiParams, graph=parseParameterWorkflow(cp.workflowJson)
  if (!graph || !comfyPromptField(graph[cp.promptNodeId])) return t('先绑定可写入的提示词节点，再开始严格 A/B。')
  if (!graphFixedSeeds(graph)) return t('此工作流没有可核实的固定 Seed，不能做严格 A/B。')
  return undefined
}

export function assertTrialChoice(cp: ComfyUiParams, schemas: ComfyObjectInfo, choice: TrialChoice) {
  const control=trialControls(cp,schemas).find(row=>row.nodeId===choice.nodeId && row.input===choice.input)
  if (!control || !validControlValue(control,choice.a) || !validControlValue(control,choice.b) || choice.a===choice.b) {
    throw new Error(t('选择一个受支持的参数，并填写两个不同的有效值。'))
  }
  const overridden=applyWorkflowOverrides(cp.workflowJson,cp.parameterOverrides,schemas)
  const values=cp.parameterOverrides?.workflowId===workflowIdentity(cp.workflowJson) ? cp.parameterOverrides.values : {}
  const graph=parseParameterWorkflow(overridden)!
  for (const [nodeId,fields] of Object.entries(values)) {
    for (const [input,value] of Object.entries(fields)) {
      if (!Object.is(graph[nodeId]?.inputs[input],value)) throw new Error(t('现有工作流参数与本机节点定义不符，未提交 A/B。'))
    }
  }
  return control
}

function normalized(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(normalized).join(',') + ']'
  if (value && typeof value==='object') return '{' + Object.entries(value)
    .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>JSON.stringify(key)+':'+normalized(item)).join(',') + '}'
  return JSON.stringify(value) ?? 'null'
}

export function onlyTrialDifference(a: ParameterWorkflow,b: ParameterWorkflow,choice: TrialChoice) {
  if (!controls.has(choice.input) || !Object.hasOwn(a,choice.nodeId) || !Object.hasOwn(b,choice.nodeId) ||
      !eligibleTrialNodes(a).has(choice.nodeId) ||
      a[choice.nodeId]?.inputs[choice.input] !== choice.a || b[choice.nodeId]?.inputs[choice.input] !== choice.b || choice.a === choice.b) return false
  const seeds = graphFixedSeeds(a)
  if (!seeds || normalized(seeds) !== normalized(graphFixedSeeds(b))) return false
  const copy=structuredClone(b)
  copy[choice.nodeId].inputs[choice.input]=choice.a
  return normalized(a)===normalized(copy)
}

export function materializeTrialPair(prepared: ParameterWorkflow, choice: TrialChoice) {
  const { nodeId,input }=choice
  if (!Object.hasOwn(prepared,nodeId) || !Object.hasOwn(prepared[nodeId].inputs,input)) throw new Error(t('工作流缺少选中的参数，未提交。'))
  const a=structuredClone(prepared), b=structuredClone(prepared)
  a[nodeId].inputs[input]=choice.a
  b[nodeId].inputs[input]=choice.b
  const seeds = graphFixedSeeds(a)
  if (!seeds || !onlyTrialDifference(a,b,choice)) throw new Error(t('实际工作流存在其他差异，未提交 A/B。'))
  return { a,b,seeds }
}

export function trialSettings(cp: ComfyUiParams, trace: ComfyTrialTrace): ComfyUiParams {
  const workflowId = workflowIdentity(cp.workflowJson)
  if (workflowId !== trace.workflowId) throw new Error(t('当前工作流与试验不同，不能采用此配置。'))
  const values = cp.parameterOverrides?.workflowId===workflowId ? structuredClone(cp.parameterOverrides.values) : {}
  const assign = (nodeId:string, input:string, value:WorkflowScalar) => {
    const node=values[nodeId] || {}
    values[nodeId]={ ...node, [input]:value }
  }
  for (const seed of trace.seeds) {
    // A default seed need not be a user-exposed node control, so don't add an
    // override for unchanged defaults; preserve explicit effective overrides.
    const raw=parseParameterWorkflow(cp.workflowJson)?.[seed.nodeId]?.inputs[seed.input]
    if (seed.value!==raw || Object.hasOwn(values[seed.nodeId] || {},seed.input)) assign(seed.nodeId,seed.input,seed.value)
  }
  assign(trace.choice.nodeId,trace.choice.input,trace.side==='A'?trace.choice.a:trace.choice.b)
  return {...cp,randomizeSeed:false,parameterOverrides:{workflowId,values}}
}

export function confirmedTrialDiff(a?: GenerationHistoryItem,b?: GenerationHistoryItem) {
  const ta=a?.snapshot?.comfyTrial, tb=b?.snapshot?.comfyTrial
  if (!ta || !tb || ta.id!==tb.id || ta.side!=='A' || tb.side!=='B' || ta.workflowId!==tb.workflowId || normalized(ta.choice)!==normalized(tb.choice)) return false
  const ga=parseParameterWorkflow(a.snapshot?.submittedWorkflowJson || ''), gb=parseParameterWorkflow(b.snapshot?.submittedWorkflowJson || '')
  return Boolean(ga && gb && onlyTrialDifference(ga,gb,ta.choice))
}
