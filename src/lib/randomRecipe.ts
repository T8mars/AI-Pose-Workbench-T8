import type { CostumeItem, PortraitItem, PoseItem, RecipeState } from '@/types/gallery'

export type ReferenceSlot = 'portrait' | 'costume' | 'pose'
export type RandomScope = 'similar' | 'all'
export interface ReferencePools { portraits?: PortraitItem[]; costumes?: CostumeItem[]; poses?: PoseItem[] }

/** Pools are already filtered by the current safety setting. */
function candidatesForSlot(recipe: RecipeState, slot: ReferenceSlot, scope: RandomScope, pools: ReferencePools) {
  const current = recipe[slot]
  if (scope === 'similar' && current?.source === 'upload') return []
  let candidates: Array<PortraitItem | CostumeItem | PoseItem>
  if (slot === 'portrait') {
    const selected = recipe.portrait
    candidates = (pools.portraits || []).filter((item) => item.source !== 'upload' && item.id !== current?.id &&
      (scope === 'all' || !selected || (item.分区 === selected.分区 && item.发长 === selected.发长)))
  } else if (slot === 'costume') {
    const selected = recipe.costume
    candidates = (pools.costumes || []).filter((item) => item.source !== 'upload' && item.id !== current?.id &&
      (scope === 'all' || !selected || (item.source === selected.source && (item.一级分类 || '现实') === (selected.一级分类 || '现实') && item.分类 === selected.分类)))
  } else {
    const selected = recipe.pose
    candidates = (pools.poses || []).filter((item) => item.source !== 'upload' && item.id !== current?.id &&
      (scope === 'all' || !selected || (item.体系 === selected.体系 && item.分类 === selected.分类)))
  }
  return candidates
}

export function randomSlot(recipe: RecipeState, slot: ReferenceSlot, scope: RandomScope, pools: ReferencePools, useDepth: boolean): RecipeState | null {
  const candidates = candidatesForSlot(recipe, slot, scope, pools)
  if (!candidates.length) return null
  const picked = candidates[Math.floor(Math.random() * candidates.length)]
  return { ...recipe, [slot]: slot === 'pose' ? { ...picked, useDepth } : picked }
}

export const SERIAL_ROUNDS = [2, 3, 4, 5, 6, 7, 8] as const
export const REFERENCE_SLOTS = ['portrait', 'costume', 'pose'] as const

export class SerialPoolTooSmall extends Error {
  readonly slot: ReferenceSlot
  readonly count: number
  constructor(slot: ReferenceSlot, count: number) {
    super('Not enough distinct reference items')
    this.slot = slot
    this.count = count
  }
}

/** Round one is the current recipe. Freeze the eligible non-repeating variants before sending. */
export function planSerialRecipes(recipe: RecipeState, count: number, scopes: Partial<Record<ReferenceSlot, RandomScope>>,
  pools: ReferencePools, useDepth: boolean, rng = Math.random): RecipeState[] {
  const slots = REFERENCE_SLOTS.filter(slot => scopes[slot] !== undefined)
  if (!slots.length || !SERIAL_ROUNDS.some(n => n === count)) throw new Error('无效的循环生成设置')
  const recipes = Array.from({ length: count }, () => ({ ...recipe }))
  for (const slot of slots) {
    if (!recipe[slot]) throw new SerialPoolTooSmall(slot, 0)
    const pool = candidatesForSlot(recipe, slot, scopes[slot]!, pools)
    // Different views of the same pose are not different poses.
    const poseKey = (item: PoseItem) => item.姿势编号 ? JSON.stringify([item.体系, item.姿势编号]) : item.id
    const alternatives = new Map<string, typeof pool[number]>()
    const selectedPose = recipe.pose
    for (const candidate of pool) {
      const pose = slot === 'pose' ? candidate as PoseItem : undefined
      const key = pose ? poseKey(pose) : candidate.id
      if (pose && selectedPose && key === poseKey(selectedPose)) continue
      if (!alternatives.has(key) || (pose && pose.角度 === selectedPose?.角度)) alternatives.set(key, candidate)
    }
    const choices = [...alternatives.values()]
    if (choices.length < count - 1) throw new SerialPoolTooSmall(slot, choices.length)
    for (let i = 1; i < count; i++) {
      const [item] = choices.splice(Math.floor(rng() * choices.length), 1)
      recipes[i] = { ...recipes[i], [slot]: slot === 'pose' ? { ...item, useDepth } : item }
    }
  }
  return recipes
}
