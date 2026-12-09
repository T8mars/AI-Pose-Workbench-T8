import type { BatchItem } from './seedanceBatch'
import type { ImageProviderId } from '@/types/gallery'

export const TASK_MILESTONES = ['prepare','submit','receipt','query','result','save'] as const
export type TaskMilestone = typeof TASK_MILESTONES[number]
export type TaskMilestones = Partial<Record<TaskMilestone,number>>
export const TASK_MILESTONE_LABEL: Record<TaskMilestone,string> = {
  prepare:'开始准备参考图', submit:'开始提交', receipt:'已记录任务编号', query:'开始按原编号查询',
  result:'已取得可保存的成片', save:'已保存到历史',
}
export const TASK_STATE_LABEL = {
  queued:'未提交', preparing:'正在准备，尚未提交', submitting:'已进入提交阶段，正在等回执',
  unknown:'回执未知：先核对渠道，不要重发', accepted:'已接单，正在查询', paused:'已有编号 · 查询已暂停',
  query:'已有编号 · 待查询', rejected:'明确未接单', capacity:'明确未接单 · 421 限流',
  download:'已出图 · 图片未取回', save:'已出图 · 本机保存失败', remote:'服务端已确认失败',
  abandoned:'已放弃本地跟踪；不等于服务器取消', saved:'结果已保存', unclear:'旧记录状态不完整，请先核对',
} as const
export type TaskState = keyof typeof TASK_STATE_LABEL
export type TaskAction = 'hold' | 'lookup' | 'reconcile' | 'save-only'
const channels = new Set<string>(['comfyui','runninghub-cn','runninghub-global','seedance','gpt','pixai','gemini','qwen','doubao'])
const knownTimes = (value: unknown): value is number =>
  typeof value==='number' && Number.isSafeInteger(value) && value>=946684800000 && value<7258118400000
const codeNumber = (value: unknown,min:number,max:number) =>
  typeof value==='number' && Number.isInteger(value) && value>=min && value<=max ? value : undefined

export function taskStamp(milestones: TaskMilestones | undefined, at: number, ...events: TaskMilestone[]): TaskMilestones {
  const next:TaskMilestones={}
  for(const k of TASK_MILESTONES) {
    const v=milestones?.[k]
    if(knownTimes(v)) next[k]=v
  }
  for(const event of events) if(next[event]===undefined && knownTimes(at)) next[event]=at
  return next
}

export function taskTimeline(history?: TaskMilestones) {
  return TASK_MILESTONES.flatMap(event=>{
    const time=history?.[event]
    return knownTimes(time)?[{event,time}]:[]
  }).sort((a,b)=>a.time-b.time)
}

export function batchDiagnosticState(item: BatchItem, paused: boolean, memoryResult: boolean): TaskState {
  if (item.status==='done') return 'saved'
  if (item.status==='failed' && item.error==='已放弃本地跟踪') return 'abandoned'
  if (item.status==='failed') {
    if (item.task && item.failure==='remote') return 'remote'
    if (!item.task && item.failure==='rejected' && item.runningHubRejection?.code===421) return 'capacity'
    if (!item.task && (item.failure==='rejected'||item.failure==='prepare'||item.failure==='reference-layout'||item.failure==='access')) return 'rejected'
    return 'unclear'
  }
  if (item.task && (item.failure==='save' || memoryResult)) return 'save'
  if (item.task && item.failure==='download') return 'download'
  if (item.status==='running') return item.task ? paused?'paused':'accepted' : 'unknown'
  if (item.status==='attention') return item.task ? 'query' : 'unknown'
  if (item.status==='unknown') return 'unknown'
  return item.status
}

export type TaskDiagnostic = {
  provider?: ImageProviderId; state: TaskState; hasReceipt: boolean; stages?: TaskMilestones
  rejection?: {http: number; code?: number}
}

export function taskRecovery(diagnostic: TaskDiagnostic, memoryResult=false): TaskAction | undefined {
  if (diagnostic.state==='capacity' && !diagnostic.hasReceipt) return 'hold'
  if (diagnostic.state==='unknown' && !diagnostic.hasReceipt) return 'reconcile'
  if (!diagnostic.hasReceipt) return
  if (diagnostic.state==='save') return memoryResult?'save-only':'lookup'
  if (['query','paused','download'].includes(diagnostic.state)) return 'lookup'
}

/** A sharing DTO, never stringify a batch, task handle, or provider error. */
export function shareTaskDiagnostic(diagnostic: TaskDiagnostic, privateRow: boolean) {
  const provider=!privateRow && diagnostic.provider && channels.has(diagnostic.provider)?diagnostic.provider:undefined
  const state=Object.hasOwn(TASK_STATE_LABEL,diagnostic.state)?diagnostic.state:'unclear'
  const http=codeNumber(diagnostic.rejection?.http,100,599)
  const code=codeNumber(diagnostic.rejection?.code,0,9999)
  return JSON.stringify({
    schema:'t8-task-diagnostic-v1',
    ...(provider?{channel:provider}:{}),
    state,
    receipt:diagnostic.hasReceipt===true?'recorded':state==='unknown'||state==='submitting'?'unconfirmed':'not-recorded',
    ...(http!==undefined && ['capacity','rejected'].includes(state)?{response:{http,...(code!==undefined?{code}:{})}}:{}),
    ...(privateRow?{}:{milestones:taskTimeline(diagnostic.stages).map(({event,time})=>({event,at:new Date(time).toISOString()}))}),
  },null,2)
}
