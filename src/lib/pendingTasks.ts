import type { ImageProviderId } from '@/types/gallery'
import type { ActiveTask, TaskHandle } from './generationTask'
import { batchProvider, type SeedanceBatch } from './seedanceBatch'

export type PendingPhase = 'queued' | 'preparing' | 'submitting' | 'running' | 'paused' | 'attention' | 'unknown'
export type PendingTaskRow = {
  key: string
  provider?: ImageProviderId
  model?: string
  taskId?: string
  batchId?: string
  position?: number
  phase: PendingPhase
}

function idOf(task?: TaskHandle) {
  return task && ('promptId' in task ? task.promptId : task.taskId)
}

export function projectPendingTasks(batches: SeedanceBatch[], paused: boolean, legacy: ActiveTask | null, trackingLegacy: boolean): PendingTaskRow[] {
  const rows: PendingTaskRow[] = []
  const known = new Set<string>()
  const add = (row: PendingTaskRow) => {
    const identity = row.taskId ? [row.provider, row.taskId].join(':') : ''
    if (identity && known.has(identity)) return
    if (identity) known.add(identity)
    rows.push(row)
  }
  for (const batch of [...batches].reverse()) {
    const provider = batchProvider(batch)
    for (const [index, item] of batch.items.entries()) {
      if (item.status === 'done' || item.status === 'failed') continue
      add({ key: item.id, provider, model: item.task?.model || batch.snapshot.models[provider]?.model, batchId: batch.id,
        taskId: item.task?.taskId, position: index + 1, phase: item.status === 'running' && paused ? 'paused' : item.status })
    }
  }
  if (legacy) {
    const provider = legacy.task?.provider || legacy.provider
    add({ key: 'legacy', provider, taskId: idOf(legacy.task),
      model: provider ? legacy.snapshot?.models[provider]?.model : undefined,
      phase: legacy.task ? legacy.paused ? 'paused' : trackingLegacy ? 'running' : 'attention' : trackingLegacy ? 'submitting' : 'unknown' })
  }
  return rows
}
