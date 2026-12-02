import { frozenLabel } from '@/lib/frozenPose'
import type { GenerationHistoryItem } from '@/types/gallery'
import { parseParameterWorkflow, workflowIdentity } from './comfyWorkflowParameters'
import { poseImagePath, referenceImageUrl } from './recipeImages'
import { costumeName, portraitTitle, poseName, t } from '@/i18n'

export interface ComparisonReference { id: string; label: string; url: string }

/** Only the submitted record supplies references; never consult the current editor. */
export function comparisonReferences(result: GenerationHistoryItem): ComparisonReference[] {
  if (result.importedWork) return result.importedWork.refs.map((ref, i) => {
    const labels = { portrait: '人像', costume: '服装', pose: '姿势', extra: '附加参考', workflow: '工作流参考图' }
    // Keep one recognized primary role per slot; extra/workflow records remain separate.
    const primary = ['portrait', 'costume', 'pose'].includes(ref.slot) && !result.importedWork!.refs.slice(0, i).some(previous => previous.slot === ref.slot)
    return { id: primary ? ref.slot : ref.slot + ':' + i, label: t(labels[ref.slot]), url: ref.imageUrl }
  })
  const snapshot = result.snapshot
  if (!snapshot?.recipe) return []
  const { recipe } = snapshot
  const refs: ComparisonReference[] = []
  const add = (id: string, label: string, url?: string) => { if (url) refs.push({ id, label, url: referenceImageUrl(url) }) }
  if (recipe.portrait) add('portrait', `${t('人像')} · ${portraitTitle(recipe.portrait)}`, recipe.portrait.原图 || recipe.portrait.缩略图)
  if (recipe.costume) add('costume', `${t('服装')} · ${costumeName(recipe.costume)}`, recipe.costume.预览图 || recipe.costume.原图 || recipe.costume.缩略图)
  if (recipe.pose) add('pose', `${t('姿势')} · ${poseName(recipe.pose)}${frozenLabel(recipe.pose) ? ' · '+t(frozenLabel(recipe.pose)) : recipe.pose.useDepth ? t('（深度图）') : ''}`, poseImagePath(recipe.pose))
  recipe.extraImages?.forEach((image, i) => add(`extra:${i}`, `${t('附加参考')} · ${image.name}`, image.url))
  const cp = snapshot.settings?.comfyuiParams
  const submitted = snapshot.submittedWorkflowJson && parseParameterWorkflow(snapshot.submittedWorkflowJson)
  const original = cp && parseParameterWorkflow(cp.workflowJson)
  const identity = recipe.workflowImagesIdentity
  if (result.provider === 'comfyui' && cp && submitted && original && identity &&
    (identity === workflowIdentity(cp.workflowJson) || identity === workflowIdentity(snapshot.submittedWorkflowJson!))) {
    const mapped = [cp.portraitNodeId, cp.costumeNodeId, cp.poseNodeId, cp.stitchedNodeId]
    for (const [nodeId, image] of Object.entries(recipe.workflowImages || {})) {
      const node = submitted[nodeId]
      if (mapped.includes(nodeId) || !node || node.class_type !== original[nodeId]?.class_type || typeof node.inputs.image !== 'string' || !node.inputs.image.trim() || node.inputs.image === '无') continue
      add(`workflow:${nodeId}`, `${t('工作流参考')} · ${image.name}`, image.url)
    }
  }
  return refs
}
