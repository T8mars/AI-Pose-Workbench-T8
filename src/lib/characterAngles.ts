import type { ApiConfig, CharacterAngleKind, CharacterAngleView, ComfyUiParams, RecipeState } from '@/types/gallery'
import { t } from '@/i18n'
import { parseParameterWorkflow, type ComfyObjectInfo, type ParameterNode } from './comfyWorkflowParameters'
import { loopbackInpaintBase } from './localInpaintRaster'

export const CHARACTER_ANGLE_LABELS = {front:'角色正面', side:'角色侧面', half:'角色半身'} as const
export const CHARACTER_ANGLE_KINDS = Object.keys(CHARACTER_ANGLE_LABELS) as CharacterAngleKind[]
const prefix = 'portrait_angle_'
const blank = '无'
export const ANGLE_SIDE_LIMIT = 768
export const ANGLE_BYTES_LIMIT = 2_500_000
const maxDataLength = 32 + 4 * Math.ceil(ANGLE_BYTES_LIMIT / 3)

export function validCharacterViews(value: unknown): value is CharacterAngleView[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 3 && new Set(value.map(row=>row?.kind)).size === value.length &&
    new Set(value.map(row=>row?.png)).size === value.length &&
    value.every(row => row && Object.hasOwn(CHARACTER_ANGLE_LABELS,row.kind) &&
      typeof row.png === 'string' && row.png.length <= maxDataLength &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(row.png) &&
      (row.enabled === undefined || row.enabled === false))
}

export function activeCharacterViews(recipe: RecipeState | null | undefined): CharacterAngleView[] {
  const card = recipe?.characterAngles
  if (!card || !recipe.portrait || recipe.portrait.id !== card.portraitId || !validCharacterViews(card.views)) return []
  return CHARACTER_ANGLE_KINDS.flatMap(kind=>card.views.filter(view=>view.kind===kind))
}

export function angleNodeKind(node: ParameterNode): CharacterAngleKind | undefined {
  const label = node._meta?.studio?.imageRole
  if (typeof label !== 'string' || !label.startsWith(prefix)) return undefined
  const kind=label.slice(prefix.length)
  return Object.hasOwn(CHARACTER_ANGLE_LABELS,kind) ? kind as CharacterAngleKind : undefined
}

type InputSlot = { kind: CharacterAngleKind; id: string; socket: string; index: number }
type Contract = { reserved: string[]; slots: InputSlot[]; issue?: string }

function imageLink(value: unknown) {
  return Array.isArray(value) && value.length===2 && typeof value[0]==='string' && value[1]===0 ? value[0] : undefined
}

/** A declaration is not enough: a distinct optional image loader must reach the
 * same identity encoder as the main portrait, after the ordinary role inputs. */
export function characterAngleContract(cp: ComfyUiParams, schemas?: ComfyObjectInfo): Contract {
  const graph = parseParameterWorkflow(cp.workflowJson)
  const reserved = Object.entries(graph || {}).flatMap(([id,node])=>angleNodeKind(node) ? [id] : [])
  if (!graph || !reserved.length) return {reserved,slots:[]}
  const blocked = (): Contract => ({reserved,slots:[],issue:t('多角角色输入声明与工作流连线不符合，未上传；请修正或换回单图工作流。')})
  if (cp.inputMode==='t2i') return blocked()
  const encoder = Object.hasOwn(graph,cp.promptNodeId) ? graph[cp.promptNodeId] : undefined
  const pattern = encoder?.class_type==='TextEncodeQwenImage21' ? /^images\.image_([1-9][0-9]?)$/ :
    encoder?.class_type==='TextEncodeQwenImageEditPlus' ? /^image([1-3])$/ : undefined
  if (!encoder || !pattern || !Object.hasOwn(graph,cp.portraitNodeId) || typeof graph[cp.portraitNodeId].inputs.image!=='string') return blocked()
  const links = Object.entries(encoder.inputs).flatMap(([socket,input])=>{
    const m = pattern.exec(socket)
    const id = imageLink(input)
    return m && id ? [{socket,index:Number(m[1]),id}] : []
  })
  if (links.filter(x=>x.id===cp.portraitNodeId).length!==1) return blocked()
  const primary = [cp.portraitNodeId,cp.costumeNodeId,cp.poseNodeId,cp.stitchedNodeId]
  const ordinary = links.filter(x=>!reserved.includes(x.id))
  const maxOrdinary = Math.max(...ordinary.map(x=>x.index))
  const slots: InputSlot[] = []
  for (const id of reserved) {
    const node = graph[id]
    const kind = angleNodeKind(node)!
    const tied = links.filter(x=>x.id===id)
    const loader = schemas?.[node.class_type]
    // This is the same optional-loader sentinel used by the workstation's character sheet.
    if (primary.includes(id) || tied.length!==1 || tied[0].index<=maxOrdinary || slots.some(x=>x.kind===kind) ||
        node.class_type!=='LoadImageGoohai' || typeof node.inputs.image!=='string' ||
        schemas && !loader?.output?.includes('IMAGE')) return blocked()
    // An auxiliary portrait must not also feed another input (pose, cloth, mask, etc.).
    const allUses=Object.values(graph).reduce((n,x)=>n+Object.values(x.inputs).filter(v=>Array.isArray(v) && v.length===2 && v[0]===id && Number.isInteger(v[1])).length,0)
    if (allUses!==1) return blocked()
    slots.push({kind,...tied[0]})
  }
  return {reserved,slots:slots.sort((a,b)=>a.index-b.index)}
}

export function characterAnglePlan(config: ApiConfig, recipe: RecipeState, origin: string, schemas?: ComfyObjectInfo) {
  const views = activeCharacterViews(recipe)
  const base = config.activeProvider==='comfyui' && recipe.editBranch?.target!=='mask'
    ? loopbackInpaintBase(config.providers.comfyui.baseUrl,origin) : undefined
  const contract = config.activeProvider==='comfyui' && recipe.editBranch?.target!=='mask'
    ? characterAngleContract(config.comfyuiParams,schemas) : {reserved:[],slots:[]}
  const matched = base && !contract.issue ? contract.slots.flatMap(slot=>{
    const view = views.find(x=>x.kind===slot.kind && x.enabled!==false)
    return view ? [{...slot,view}] : []
  }) : []
  return {views,base,contract,matched,blank}
}
