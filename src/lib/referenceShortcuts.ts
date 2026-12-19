import type { ReferenceKind } from './recipeImages'

export const REFERENCE_SHORTCUTS_KEY = 't8_reference_shortcuts_v1'
export const REFERENCE_RECENTS_LIMIT = 10
export const REFERENCE_STARS_LIMIT = 120
export type ShortcutSource = 'builtin' | 'custom' | 'fan'
export type ReferenceShortcut = { id: string; source: ShortcutSource }
type SlotShortcuts = { recent: ReferenceShortcut[]; starred: ReferenceShortcut[] }
export type ReferenceShortcuts = Record<ReferenceKind, SlotShortcuts>
export type ShortcutMode = 'browse' | keyof SlotShortcuts

export function shortcutKey({ id, source }: ReferenceShortcut) {
  return source + ':' + id
}

function cleanList(value: unknown, limit: number, kind: ReferenceKind): ReferenceShortcut[] {
  if (!Array.isArray(value)) return []
  const keys = new Set<string>()
  const normalized: ReferenceShortcut[] = []
  for (const entry of value) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || entry.id.length > 180 ||
        (entry.source !== 'builtin' && entry.source !== 'custom' && !(kind === 'costume' && entry.source === 'fan')) ||
        keys.has(shortcutKey(entry))) continue
    const item = { id: entry.id, source: entry.source }
    keys.add(shortcutKey(item))
    normalized.push(item)
    if (normalized.length >= limit) break
  }
  return normalized
}

export function normalizeReferenceShortcuts(input?: Partial<ReferenceShortcuts>): ReferenceShortcuts {
  function slot(kind: ReferenceKind): SlotShortcuts {
    return { recent: cleanList(input?.[kind]?.recent, REFERENCE_RECENTS_LIMIT, kind),
      starred: cleanList(input?.[kind]?.starred, REFERENCE_STARS_LIMIT, kind) }
  }
  return { portrait: slot('portrait'), costume: slot('costume'), pose: slot('pose') }
}

export class StarCapacityError extends Error {
  readonly oldest: string
  constructor(oldest: string) {
    super('Star limit reached: ' + REFERENCE_STARS_LIMIT)
    this.oldest = oldest
  }
}

// Persist the intended button state, not a blind toggle against a newer tab's data.
// Callers without an explicit state keep the original single-click API.
export function updateReferenceShortcuts(input: ReferenceShortcuts | undefined,
  kind: ReferenceKind, field: keyof SlotShortcuts, entry: ReferenceShortcut,
  desired?: boolean, replaceOldest?: string) {
  const data = normalizeReferenceShortcuts(input)
  const [clean] = cleanList([entry], 1, kind)
  if (!clean) return data
  const list = data[kind][field]
  const key = shortcutKey(clean)
  const others = list.filter(item => shortcutKey(item) !== key)
  if (field === 'recent') {
    data[kind].recent = [clean, ...others].slice(0, REFERENCE_RECENTS_LIMIT)
    return data
  }
  const hasStar = others.length !== list.length
  if (desired === hasStar) return data
  if (!hasStar && list.length >= REFERENCE_STARS_LIMIT) {
    const oldest = shortcutKey(list[list.length - 1])
    if (replaceOldest !== oldest) throw new StarCapacityError(oldest)
    others.pop()
  }
  data[kind].starred = hasStar ? others : [clean, ...others]
  return data
}

/** Resolve only against the currently visible collection; deleted assets and locked
 * categories cannot leak an old name, thumbnail, or selection through shortcuts. */
export function resolveShortcuts<T>(visible: readonly T[], list: readonly ReferenceShortcut[], identity: (entry: T) => ReferenceShortcut): T[] {
  const available = new Map(visible.map(entry => [shortcutKey(identity(entry)), entry]))
  return list.flatMap(ref => {
    const match = available.get(shortcutKey(ref))
    return match === undefined ? [] : [match]
  })
}
