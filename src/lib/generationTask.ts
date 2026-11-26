export const TASK_STORAGE_KEY = 'pose_atlas_active_task_v1'
import type { ComfyTaskHandle } from '@/services/aiGenerator'
import type { PixAiTaskHandle } from '@/services/pixai'
import type { SeedanceTaskHandle } from '@/services/seedance'
import type { GenerationSnapshot, ImageProviderId } from '@/types/gallery'

import type { RunningHubTaskHandle } from '@/services/runningHub'

export type TaskHandle = ComfyTaskHandle | PixAiTaskHandle | SeedanceTaskHandle | RunningHubTaskHandle
export interface ActiveTask {
  task?: TaskHandle
  paused?: boolean
  provider?: ImageProviderId
  baseUrl?: string
  prompt: string
  summary: string
  unknown?: boolean
  snapshot?: GenerationSnapshot
}
export function migrateActiveTask(record: ActiveTask): ActiveTask {
  if (!record.task || record.task.provider) return record
  return { ...record, provider: 'comfyui', task: { ...record.task, provider: 'comfyui' } }
}
export function taskHistoryId(task?: TaskHandle): string {
  if (!task) return crypto.randomUUID()
  return 'promptId' in task ? `comfy:${task.baseUrl}:${task.promptId}` : `${task.provider}:${task.baseUrl}:${task.taskId}`
}
