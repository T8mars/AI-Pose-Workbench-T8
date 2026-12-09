import { t } from '@/i18n'
import { loopbackInpaintBase } from './localInpaintRaster'
import { editableRasterHref } from './localInpaintBrowser'
import { independentReferences } from './requestReferences'
import { referenceImageUrl } from './recipeImages'
import { workflowIdentity } from './comfyWorkflowParameters'
import type { ApiConfig, GenerationHistoryItem, RecipeState } from '@/types/gallery'

export type PrivacyKind = 'asset' | 'draft' | 'job' | 'result'
export type PrivacyMarks = Record<string, true>
type Ref = { id: string; source?: string }
export const PRIVACY_MARKS_KEY='t8_manual_privacy_marks_v1'
export const STARTUP_LOCK_KEY='t8_startup_privacy_lock_v1'
export const UNLOCK_SESSION_KEY='t8_privacy_unlock_session_v1'
export const MAX_PRIVACY_MARKS=12000

function key(kind: PrivacyKind, id: string) { return kind + ':' + id }
export function isMarked(marks: PrivacyMarks | undefined, kind: PrivacyKind, id: string) {
  return Boolean(marks && Object.hasOwn(marks,key(kind,id)) && marks[key(kind,id)]===true)
}
export function changedPrivacy(marks: PrivacyMarks | undefined, kind: PrivacyKind, id: string, restricted: boolean): PrivacyMarks {
  if (!id || id.length>1024 || /[\u0000-\u001f]/.test(id)) throw new Error(t('无法保存此隐私标签。'))
  const before = marks || {}
  if (isMarked(before,kind,id)===restricted) return before
  if (restricted && Object.keys(before).length>=MAX_PRIVACY_MARKS) throw new Error(t('本地隐私标签数量已达上限。'))
  const after={...before}
  if (restricted) after[key(kind,id)]=true
  else delete after[key(kind,id)]
  return after
}

export function assetIsPrivate(asset: Ref | null | undefined, marks?: PrivacyMarks) {
  return Boolean(asset && isMarked(marks,'asset',asset.id))
}

export function recipeIsPrivate(recipe: RecipeState | null | undefined, marks?: PrivacyMarks) {
  if (!recipe) return false
  return recipe.privateLocal===true || recipe.editBranch?.privateLocal===true
    || [recipe.portrait,recipe.costume,recipe.pose,...(recipe.extraImages || []),...Object.values(recipe.workflowImages || {})].some(ref=>assetIsPrivate(ref,marks))
    || Boolean(recipe.editBranch && (isMarked(marks,'result',recipe.editBranch.parentId) || isMarked(marks,'job',recipe.editBranch.parentId)))
}

export function jobIsPrivate(id: string, recipe: RecipeState, marks?: PrivacyMarks) {
  return isMarked(marks,'job',id) || recipeIsPrivate(recipe,marks)
}

export function isProtectedLocalOutput(item: GenerationHistoryItem) {
  return item.snapshot?.settings?.activeProvider==='comfyui' && item.snapshot.settings.comfyuiParams?.profileLocalOnly===true && item.snapshot.recipe.editBranch?.target!=='mask'
}

export function outputIsPrivate(item: GenerationHistoryItem, marks?: PrivacyMarks) {
  return item.privateLocal===true || isProtectedLocalOutput(item) || isMarked(marks,'result',item.id)
    || isMarked(marks,'job',item.id) || recipeIsPrivate(item.snapshot?.recipe,marks)
}

export function effectiveOutputPrivacy(item:GenerationHistoryItem, marks?:PrivacyMarks):GenerationHistoryItem {
  return outputIsPrivate(item,marks) && item.privateLocal!==true ? {...item,privateLocal:true} : item
}

export function privateLocalIssue(config:ApiConfig, recipe:RecipeState, origin:string, locked:boolean) {
  if (locked) return t('这份草稿含私密内容，请先解锁当前会话。')
  if (config.activeProvider!=='comfyui' || !loopbackInpaintBase(config.providers.comfyui.baseUrl,origin)) {
    return t('私密配方只可发往明确端口的本机 ComfyUI；未上传或提交。')
  }
  const workflowMatched=recipe.workflowImagesIdentity===workflowIdentity(config.comfyuiParams.workflowJson)
  const references=[...independentReferences(recipe).map(ref=>ref.source),
    ...(workflowMatched ? Object.values(recipe.workflowImages || {}).map(ref=>ref.url) : [])]
  if (references.some(source=>!editableRasterHref(referenceImageUrl(source)))) {
    return t('私密配方只读取已保存在本机的图片。')
  }
  if (recipe.editBranch?.target!=='mask' && config.comfyuiParams.stitchedNodeId && config.comfyuiParams.stitchedNodeId!=='none') {
    return t('私密配方不会自动合成参考拼图，请直接在工作流绑定本地图像。')
  }
  return undefined
}

/** Unmarked is a visibility choice, never a reviewed/safe verdict. */
export function startupLocked(raw:string|null) { return raw!=='false' }

export function safeModeOnStart(options:{startup:string|null;session:string|null;legacy:string|null}) {
  return startupLocked(options.startup) ? options.session!=='unlocked' : options.legacy!=='false'
}
