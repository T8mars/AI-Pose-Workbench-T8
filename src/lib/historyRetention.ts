import type { GenerationHistoryItem } from '@/types/gallery'

export const HISTORY_LIMIT = 80
export const RETENTION_LIMIT = 10

export function addHistoryRecord(current: GenerationHistoryItem[], next: GenerationHistoryItem) {
  const found = current.find(item => item.id === next.id)
  const records = [{ ...next, retained: found?.retained ?? false }, ...current.filter(item => item.id !== next.id)]
  let remaining = Math.max(0, HISTORY_LIMIT - records.filter(item => item.retained).length)
  return records.filter(item => item.retained || remaining-- > 0)
}

// Work pack identifiers are stable across imports. A button from an older
// tab must not operate on a different instance of the same pack.
export class HistoryEntryChanged extends Error {
  constructor() { super('这张成片已不在历史中。') }
}

function historyEntry(current: GenerationHistoryItem[], id: string, expectedCreatedAt?: number) {
  const selected = current.find(item => item.id === id)
  if (!selected || (expectedCreatedAt !== undefined && !Object.is(selected.createdAt, expectedCreatedAt))) {
    throw new HistoryEntryChanged()
  }
  return selected
}

export function removeHistoryRecord(current: GenerationHistoryItem[], item: Pick<GenerationHistoryItem, 'id' | 'createdAt'>) {
  const selected = historyEntry(current, item.id, item.createdAt)
  return current.filter(row => row !== selected)
}

export function retainHistoryRecord(current: GenerationHistoryItem[], id: string, retained: boolean, expectedCreatedAt?: number) {
  const selected = historyEntry(current, id, expectedCreatedAt)
  if (Boolean(selected.retained) === retained) return current
  if (retained && current.filter(item => item.retained).length >= RETENTION_LIMIT) {
    throw new Error('最多保留 10 张成片，请先取消一张的保留。')
  }
  return current.map(item => item.id === id ? { ...item, retained } : item)
}
