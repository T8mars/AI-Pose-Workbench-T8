import { frozenLabel } from '@/lib/frozenPose'
import { poseImagePath } from '@/lib/recipeImages'
import type { ImageProviderId, RecipeState } from '@/types/gallery'

type SingleReference = {
  kind: 'portrait' | 'costume' | 'pose' | 'extra'
  id: string
  label: string
  name: string
  variants: string[]
  source: string
}
type SheetReference = { kind: 'sheet'; label: string; members: SingleReference[] }
export type RequestReference = SingleReference | SheetReference

export const purposeLabels={scene:'仅场景',lighting:'仅光色',accessory:'仅配饰'} as const
export function independentReferences(recipe: RecipeState): SingleReference[] {
  const { portrait, costume, pose } = recipe
  const rows: SingleReference[] = []
  const add = (entry: Omit<SingleReference, 'source'> & { source?: string }) => {
    if (entry.source) rows.push({ ...entry, source: entry.source })
  }
  if (portrait) add({ kind: 'portrait', id: portrait.id, label: portrait.settingCard ? '角色设定卡' : '人像', name: portrait.标题, variants: [],
    source: portrait.原图 || portrait.缩略图 })
  if (costume) add({ kind: 'costume', id: costume.id, label: '服装', name: costume.服装名称,
    variants: [costume.views?.find((view) => view.id === costume.selectedView)?.label || costume.selectedView || ''].filter(Boolean),
    source: costume.预览图 || costume.原图 || costume.缩略图 })
  if (pose) add({ kind: 'pose', id: pose.id, label: '姿势', name: pose.姿势名称,
    variants: [pose.角度, frozenLabel(pose) || (pose.source === 'upload' ? '上传图' : pose.useDepth ? '深度图' : '白模')].filter(Boolean),
    source: poseImagePath(pose) })
  for (const extra of recipe.extraImages ?? []) {
    add({ kind: 'extra', id: extra.id, label: '附加图', name: extra.name, variants: extra.purpose&&Object.hasOwn(purposeLabels,extra.purpose)?[purposeLabels[extra.purpose]]:[], source: extra.url })
  }
  return rows
}

export function requestReferencePlan(recipe: RecipeState, stitched: boolean): RequestReference[] {
  const refs = independentReferences(recipe)
  return stitched && refs.length ? [...refs, { kind: 'sheet', label: '合成拼图', members: refs }] : refs
}

export type ReferenceAnchor = { provider: ImageProviderId; refs: RequestReference[] }

/** Keep core slots and edit-branch source bindings outside the reorder controls. */
export function moveExtraReference(recipe: RecipeState, id: string, direction: -1 | 1): RecipeState {
  const images = recipe.extraImages
  if (!images || recipe.editBranch || images.some(item => item.role)) return recipe
  const index = images.findIndex(item => item.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= images.length) return recipe
  const extraImages = images.slice()
  extraImages[index] = images[target]
  extraImages[target] = images[index]
  return { ...recipe, extraImages }
}

export function sameReference(left: RequestReference | undefined, right: RequestReference | undefined): boolean {
  if (!left || !right) return left === right
  if (left.kind === 'sheet' || right.kind === 'sheet') {
    return left.kind === 'sheet' && right.kind === 'sheet' && left.members.length === right.members.length &&
      left.members.every((item, index) => sameReference(item, right.members[index]))
  }
  return left.kind === right.kind && left.id === right.id && left.source === right.source &&
    left.variants.join('\0') === right.variants.join('\0')
}

const digits = '零一二三四五六七八九'
function pictureNumber(raw: string) {
  const value = raw.normalize('NFKC')
  if (/^[1-9][0-9]{0,2}$/.test(value)) return Number(value)
  if (value === '两') return 2
  if (value.length === 1) return value === '十' ? 10 : digits.indexOf(value)
  if (!value.includes('十')) return 0
  const [tens, ones] = value.split('十')
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0)
}

export function referencedPictureNumbers(prompt: string) {
  const matches = prompt.matchAll(/(?:<Picture\s+([0-9０-９]{1,3})\s*>|(?<![出绘制生])(?:参考图|图(?:片)?)\s*([0-9０-９]{1,3}(?![0-9０-９A-Za-z]|\s*张)|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九]))/giu)
  return [...new Set(Array.from(matches, (match) => pictureNumber(match[1] || match[2])).filter((index) => index > 0))].sort((a, b) => a - b)
}

export function referenceNumberChanges(numbers: number[], current: ReferenceAnchor, previous?: ReferenceAnchor) {
  return numbers.flatMap((number) => {
    const before = previous?.refs[number - 1]
    const after = current.refs[number - 1]
    return !after || (previous && !sameReference(before, after)) ? [{ number, before, after }] : []
  })
}
