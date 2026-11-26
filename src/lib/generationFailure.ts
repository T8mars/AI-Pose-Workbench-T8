import type { BatchItem } from '@/lib/seedanceBatch'

export class GenerationResultUnavailable extends Error {}
export type BatchFailureKind = 'prepare' | 'access' | 'rejected' | 'remote' | 'download' | 'query' | 'save'

export function batchFailureGuidance(item: BatchItem) {
  if (item.status === 'unknown') return '没有收到可靠回执。请在对应渠道核对任务；确认编号后只查询，不要重发。'
  if (item.status === 'attention') {
    if (item.failure === 'download') return '原任务未能下载有效图片。请按原编号重新查询结果，不要重发。'
    if (item.failure === 'save') return '图片未能保存到历史。请检查本机存储空间，再按原编号恢复。'
    return '查询原任务失败。请检查网络和原渠道配置，再按原编号恢复。'
  }
  if (item.status !== 'failed') return undefined
  if (item.error === '已放弃本地跟踪') return item.error
  if (item.failure === 'access') return '未提交。请先检查对应地区的应用和 Key，再重试。'
  if (item.failure === 'prepare') return '参考图或参数准备失败，未提交。请检查文件和设置后再试。'
  if (item.failure === 'remote' || item.task) return '服务端已确认生成失败。重试会提交新任务。'
  return '服务端未接受此任务。请检查渠道配置和参数后再试。'
}
