import type { PoseItem } from '@/types/gallery'

export const POSE_SKIP_KEY = 't8_skip_pose_views_v1'
const changeEvent = 't8-pose-skip-change'
const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 256 && ![...id].some(char => char.charCodeAt(0) < 32)
let cache: { raw: string | null; ids: ReadonlySet<string> } | undefined

export function parsePoseSkips(raw: string | null): ReadonlySet<string> {
  const values: unknown = raw ? JSON.parse(raw) : []
  if (!Array.isArray(values) || values.length > 20000 || !values.every(validId)) throw new Error('跳过的视角记录无法读取。')
  return new Set(values)
}

// This preference only applies to the built-in catalog. A line drawing and its
// depth plate share one view ID. Uploaded images never inherit a catalog skip.
export function poseSkips(): ReadonlySet<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(POSE_SKIP_KEY)
    if (cache?.raw !== raw || !cache) cache = { raw, ids: parsePoseSkips(raw) }
    return cache.ids
  } catch { return cache?.ids ?? new Set() }
}
export function skippedPose(item?: PoseItem | null, ids = poseSkips()) {
  return !!item && item.source !== 'upload' && ids.has(item.id)
}
export function checkPoseList(poses: (PoseItem | null | undefined)[]) {
  const ids = poseSkips()
  const at = poses.findIndex(item => skippedPose(item, ids))
  if (at >= 0) throw new Error('第 ' + (at + 1) + ' 项的姿势视角已被跳过，请更换或在动作姿势库中恢复。')
}
export function setPoseSkip(item: PoseItem, skip: boolean) {
  if (item.source === 'upload' || !validId(item.id)) throw new Error('请在内置图库选择要跳过的视角。')
  const ids = new Set(parsePoseSkips(localStorage.getItem(POSE_SKIP_KEY)))
  if (skip) ids.add(item.id)
  else ids.delete(item.id)
  if (ids.size > 20000) throw new Error('跳过的视角过多。')
  localStorage.setItem(POSE_SKIP_KEY, JSON.stringify([...ids]))
  window.dispatchEvent(new Event(changeEvent))
}
export function watchPoseSkips(changed: () => void) {
  const listener = (event: StorageEvent) => {
    if (event.key === POSE_SKIP_KEY || event.key === null) changed()
  }
  window.addEventListener('storage', listener)
  window.addEventListener(changeEvent, changed)
  return () => {
    window.removeEventListener('storage', listener)
    window.removeEventListener(changeEvent, changed)
  }
}
