import { sameSlot } from './referenceTrail'
import type { RecipeState } from '@/types/gallery'
import { actionKey, itemKey, materialKey, photoSlots, type Locks, type PhotoSlot } from './photoPlan'

export function directorLocks(master: Locks, local: Locks): Locks {
  return {
    portrait: master.portrait || local.portrait,
    costume: master.costume || local.costume,
    pose: master.pose || local.pose,
  }
}

export function changedFixedSlot(base: RecipeState, next: RecipeState, master: Locks): PhotoSlot | undefined {
  return photoSlots.find(k => master[k] && !sameSlot(base,next,k))
}

type Round = { i: number; recipe: RecipeState; selected: boolean; queued: boolean; missing?: PhotoSlot[]; issue?: string }
export type RoundSet = { count: number; views: number; jump?: number }

// Use original round numbers throughout, including under a filter. One camera
// per pose group and multiple garment views aren't additional poses or outfits.
export function selectedReferences(chosen: Round[], slot: PhotoSlot): RoundSet {
  const materials = new Set<string>(), views = new Set<string>()
  let first: string | undefined, firstView: string | undefined, jump: number | undefined, otherView: number | undefined
  for (const {i,recipe,selected,queued,missing,issue} of chosen) {
    if (!selected || queued || missing?.length || issue) continue
    const ref = recipe[slot]
    const identity = slot === 'pose' ? actionKey(recipe.pose) : materialKey(ref)
    const view = itemKey(ref)
    first ??= identity
    firstView ??= view
    if (identity !== first) jump ??= i+1
    if (view !== firstView) otherView ??= i+1
    if (!ref) continue
    materials.add(identity)
    views.add(view)
  }
  return { count: materials.size, views: views.size, jump: jump ?? otherView }
}

export function directorReview(rows: Round[], lastEdit: number[] | undefined, copies: number, max: number | undefined | null, hold: boolean) {
  const available = rows.filter(r => !r.queued && !r.missing?.length)
  const selected = available.filter(r => r.selected)
  const changed = new Set(lastEdit)
  const light = available.filter(r => changed.has(r.i+1))
  const unselected = light.filter(r => !r.selected).map(r => r.i+1)
  const other = light.length ? selected.filter(r => !changed.has(r.i+1)).map(r => r.i+1) : []
  const total = selected.length * copies
  const sending = hold || max === null || selected.some(r=>r.issue) ? 0 : Math.min(total, max ?? total)
  const end = sending ? { round: selected[Math.floor((sending-1)/copies)].i+1, copy: (sending-1)%copies+1 } : undefined
  const refs = photoSlots.map(slot => ({ slot, ...selectedReferences(selected, slot) }))
  return { refs, total, sending, left: total-sending, end, unselected, other, light, mismatch: !!(unselected.length || other.length) }
}
