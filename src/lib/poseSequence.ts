import { isNsfwCostume, isNsfwPose } from '@/api/gallery'
import type { PoseItem, RecipeState } from '@/types/gallery'

export const MIN_POSE_SEQUENCE = 3
export const MAX_POSE_SEQUENCE = 10
export type PoseSequenceRow = { id: string; pose: PoseItem }

export function validPoseSequenceLength(n: number) {
  return Number.isInteger(n) && n >= MIN_POSE_SEQUENCE && n <= MAX_POSE_SEQUENCE
}

export function poseSequenceMode(pose: PoseItem) {
  return pose.source !== 'upload' && Boolean(pose.useDepth)
}

export function poseSequenceKey(pose: PoseItem) {
  return [pose.source ?? 'builtin', pose.id, poseSequenceMode(pose) ? 'depth' : 'line'].join(':')
}

export function movePoseSequence(rows: PoseSequenceRow[], index: number, offset: -1 | 1) {
  const to = index + offset
  if (index < 0 || index >= rows.length || to < 0 || to >= rows.length) return rows
  const next = [...rows]
  ;[next[index], next[to]] = [next[to], next[index]]
  return next
}

export class PoseSequenceError extends Error {
  readonly reason: 'count' | 'missing' | 'restricted' | 'duplicate'
  readonly item?: string
  constructor(reason: PoseSequenceError['reason'], item?: string) {
    super(reason)
    this.reason = reason
    this.item = item
  }
}

/** Build new, ordered recipes from a local catalogue lookup. Do not silently substitute a row. */
export function planExplicitPoseSequence(base: RecipeState, rows: readonly PoseSequenceRow[],
  available: readonly PoseItem[], safeMode: boolean) {
  if (!base.portrait || !base.costume || !validPoseSequenceLength(rows.length)) throw new PoseSequenceError('count')
  if (safeMode && isNsfwCostume(base.costume)) throw new PoseSequenceError('restricted')
  const live = new Map(available.map(pose => [poseSequenceKey({ ...pose, useDepth: false }), pose]))
  const seen = new Set<string>()
  return rows.map(row => {
    const found = live.get(poseSequenceKey({ ...row.pose, useDepth: false }))
    if (!found?.原图 || !found.缩略图) throw new PoseSequenceError('missing', row.pose.姿势编号 || row.pose.id)
    if (safeMode && isNsfwPose(found)) throw new PoseSequenceError('restricted', found.姿势编号 || found.id)
    const selected = { ...found, useDepth: poseSequenceMode(row.pose) }
    const key = poseSequenceKey(selected)
    if (seen.has(key)) throw new PoseSequenceError('duplicate', found.姿势编号 || found.id)
    seen.add(key)
    return structuredClone({ ...base, pose: selected })
  })
}
