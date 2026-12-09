import type { ImageProviderId } from '@/types/gallery'
import type { ActiveTask, TaskHandle } from './generationTask'
import { batchProvider, type BatchItem, type SeedanceBatch } from './seedanceBatch'
import { batchDiagnosticState, taskTimeline, type TaskDiagnostic } from './taskDiagnostics'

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

export type DiagnosticTaskRow = Omit<PendingTaskRow,'phase'> & {diagnostic:TaskDiagnostic;memory:boolean}
export function projectTaskDiagnostics(batches:SeedanceBatch[],paused:boolean,legacy:ActiveTask|null,trackingLegacy:boolean,memory:Record<string,string>) {
  const pending=projectPendingTasks(batches,paused,legacy,trackingLegacy)
  const batchItems=new Map<string,BatchItem>()
  const recent: Array<{row:DiagnosticTaskRow;at:number}>=[]
  function diagnostic(row: Omit<PendingTaskRow,'phase'>,item?:BatchItem,phase?:PendingPhase):DiagnosticTaskRow {
    const hasLocal=Boolean(item?.task && Object.hasOwn(memory,item.id) && memory[item.id])
    const state=item?batchDiagnosticState(item,paused,hasLocal):phase==='attention'?'query':phase==='running'?'accepted':phase??'unclear'
    return {...row,diagnostic:{provider:row.provider,state,hasReceipt:!!row.taskId,stages:item?.milestones,rejection:item?.runningHubRejection},memory:hasLocal}
  }
  for(const batch of batches) {
    const provider=batchProvider(batch)
    for(const [index,item] of batch.items.entries()) {
      batchItems.set(item.id,item)
      if(item.status==='failed'||item.status==='done') {
        const row=diagnostic({key:item.id,provider,taskId:item.task?.taskId,model:item.task?.model,
          batchId:batch.id,position:index+1},item)
        recent.push({row,at:taskTimeline(item.milestones).at(-1)?.time??batch.createdAt})
      }
    }
  }
  return {
    pending:pending.map(({phase,...row})=>diagnostic(row,batchItems.get(row.key),phase)),
    recent:recent.sort((a,b)=>b.at-a.at).slice(0,20).map(x=>x.row),
  }
}
