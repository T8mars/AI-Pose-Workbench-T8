import type { GenerationHistoryItem } from '@/types/gallery'

// Work pack IDs are deterministic. A re-import is a new row, not an old check.
export function historyRowKey(row: Pick<GenerationHistoryItem, 'createdAt' | 'id'>) {
  return row.createdAt + ':' + row.id
}

export function historyFilter(rows: GenerationHistoryItem[], query: string, retainedOnly: boolean, checked: string[]) {
  const keywords = query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
  const visible = rows.filter(row => {
    if (retainedOnly && !row.retained) return false
    if (!keywords.length) return true
    const text = [row.recipeSummary, row.model, row.prompt].join(' ').normalize('NFKC').toLowerCase()
    return keywords.every(word => text.includes(word))
  })
  const byKey = new Map(rows.map(row => [historyRowKey(row), row]))
  const visibleKeys = new Set(visible.map(historyRowKey))
  const liveChecks = checked.filter(key => byKey.has(key))
  const activeChecks = liveChecks.filter(key => visibleKeys.has(key))
  return { visible, byKey, liveChecks, activeChecks }
}
