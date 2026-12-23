import type { BatchItem } from '@/lib/seedanceBatch'

export class GenerationResultUnavailable extends Error {}
// Only for an explicit upload rejection, before any generation is sent.
// The queue may retain the allowlisted status, never a provider response.
export class ReferenceUploadAccessError extends Error {
  readonly status: 401 | 403
  constructor(status: 401 | 403, message: string) {
    super(message)
    this.status = status
  }
}
export class RunningHubReferenceLayoutError extends Error {}
export interface RunningHubSubmitDiagnostic { http: number; code?: number }

export function runningHubSubmitDiagnostic(http: number, value: unknown): RunningHubSubmitDiagnostic {
  const code = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,4}$/.test(value) ? Number(value) : undefined
  return { http, code: code !== undefined && Number.isInteger(code) && code >= 0 && code <= 9999 ? code : undefined }
}

export function runningHubRejectionHint({ http, code }: RunningHubSubmitDiagnostic) {
  if (http === 401 || http === 403 || code === 806 || code === 811 || code === 1002) return '请检查所在地区的 API Key 和应用权限。'
  if (code === 416 || code === 812) return 'RunningHub 报告当前账户或计费额度不足，请检查对应地区的可用额度。'
  if (code === 421) return 'RunningHub 共享 API 并发已满。可移回本地待提交，等名额释放后再手动提交。'
  if (code === 415 || code === 1003) return 'RunningHub 报告资源或请求频率超限，请等已有任务结束后再重试。'
  if (code === 301 || code === 433 || http === 422) return 'RunningHub 未通过参数或工作流校验，请核对应用的输入字段。'
  if (code === 810 || code === 901) return 'RunningHub 报告应用不可运行或找不到，请检查应用是否仍可访问。'
}

export type BatchFailureKind = 'prepare' | 'reference-layout' | 'access' | 'rejected' | 'remote' | 'download' | 'query' | 'save'

export function batchFailureGuidance(item: BatchItem) {
  if (item.status === 'unknown') return '没有收到可靠回执。请在对应渠道核对任务；确认编号后只查询，不要重发。'
  if (item.status === 'attention') {
    if (item.failure === 'download') return '原任务未能下载有效图片。请按原编号重新查询结果，不要重发。'
    if (item.failure === 'save') return '图片未能保存到历史。请检查本机存储空间，再按原编号恢复。'
    return '查询原任务失败。请检查网络和原渠道配置，再按原编号恢复。'
  }
  if (item.status !== 'failed') return undefined
  if (item.error === '已放弃本地跟踪') return item.error
  if (item.failure === 'access') {
    if (!item.task && item.uploadAccess === 401) return '参考图上传失败（HTTP 401）。未提交生成任务，请检查当前渠道的 API Key。'
    if (!item.task && item.uploadAccess === 403) return '参考图上传失败（HTTP 403）。未提交生成任务，请检查上传权限和代理配置。'
    return '未提交。请先检查对应地区的应用和 Key，再重试。'
  }
  if (item.failure === 'reference-layout') return 'RunningHub 应用的参考图槽位重复或编号不明确。未上传图片，也未提交任务；请检查应用的参考图输入配置。'
  if (item.failure === 'prepare') return '参考图或参数准备失败，未提交。请检查文件和设置后再试。'
  if (item.failure === 'rejected' && !item.task && item.runningHubRejection?.code === 421) return 'RunningHub 未接单，当前没有任务编号。'
  if (item.failure === 'remote' || item.task) return '服务端已确认生成失败。重试会提交新任务。'
  return '服务端未接受此任务。请检查渠道配置和参数后再试。'
}
