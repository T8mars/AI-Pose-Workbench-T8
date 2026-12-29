import { isRunningHubProvider, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_ANGLE_MODEL_NAME, type RunningHubProvider } from './runningHubEndpoints'
import type { RunningHubTaskHandle } from '@/services/runningHub'

export const RH_ANGLE_RECEIPT = 't8_rh_angle_edit_receipt_v1'
export const RH_ANGLE_LOCK = RH_ANGLE_RECEIPT + ':exclusive'
export type AngleReceipt = { provider: RunningHubProvider; at: number } & (
  { state:'unknown' } | { state:'pending'|'complete'|'failed'; taskId:string; needsReview?:true }
)

/** This is a receipt, not a draft: never persist images, prompts or credentials. */
export function parseAngleReceipt(raw: string|null): AngleReceipt|null {
  if (raw === null) return null
  try {
    const row = JSON.parse(raw) as Partial<AngleReceipt> | null
    if (!row || !isRunningHubProvider(row.provider) || typeof row.at !== 'number' || !Number.isFinite(row.at) || row.at < 1) throw new Error()
    const core = {provider:row.provider,at:row.at}
    if (row.state === 'unknown') return {...core,state:'unknown'}
    if (['pending','complete','failed'].includes(row.state??'') &&
        'taskId' in row && isRunningHubTaskId(row.taskId)) {
      return {...core,state:row.state as 'pending'|'complete'|'failed',taskId:row.taskId,
        ...(row.state==='pending' && row.needsReview === true ? {needsReview:true as const} : {})}
    }
  } catch { /* Don't interpret corrupt storage as permission to retry. */ }
  throw new Error('多角编辑的本地任务记录无法读取；为防止重复扣费，未提交。')
}

export function readAngleReceipt(): AngleReceipt|null {
  return parseAngleReceipt(localStorage.getItem(RH_ANGLE_RECEIPT))
}

export function writeAngleReceipt(row: AngleReceipt|null) {
  if (row === null) localStorage.removeItem(RH_ANGLE_RECEIPT)
  else {
    const safe = parseAngleReceipt(JSON.stringify(row))
    localStorage.setItem(RH_ANGLE_RECEIPT, JSON.stringify(safe))
  }
}

export function angleTaskHandle(row: AngleReceipt): RunningHubTaskHandle {
  if (row.state === 'unknown') throw new Error('请先核对原任务编号。')
  return { provider:row.provider, baseUrl:RUNNINGHUB_APPS[row.provider].origin, taskId:row.taskId,
    model:RUNNINGHUB_ANGLE_MODEL_NAME, submittedAt:row.at }
}
