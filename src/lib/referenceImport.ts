import { assetIsPrivate, type PrivacyMarks } from './manualPrivacy'
import type { ReferenceItems, ReferenceKind } from './recipeImages'

type Item = ReferenceItems[ReferenceKind]
export type ImportChoice = { keepCopies: boolean; privateBatch: boolean }
export type ReferencePreview = {
  fresh: number
  within: number
  existing: number
  sameName: number
  skipped: string[]
  compare: (signal: AbortSignal) => Promise<import('./referenceSimilarity').SimilarityReview>
  commit: (choice: ImportChoice) => Promise<number>
}

// Uploaded files use FileReader's canonical base64. Compare the actual payload,
// never just a name, size or thumbnail; do not load URLs, catalog or fan packs.
function payload(url: string) {
  const comma = url.indexOf(',')
  if (comma < 0 || !/^data:[^,]*;base64$/i.test(url.slice(0, comma))) return ''
  return url.slice(comma + 1).replace(/\s/g, '').replace(/=+$/, '')
}

function nameOf(item: Item) {
  const name = '姿势名称' in item ? item.姿势名称 : '服装名称' in item ? item.服装名称 : item.标题
  return (name || '').normalize('NFKC').trim().toLowerCase()
}

export function planReferenceImport<T extends Item>(rows: readonly T[], incoming: readonly T[], safeMode: boolean, marks: PrivacyMarks) {
  const prior = new Set<string>()
  const batch = new Set<string>()
  const names = new Set<string>()
  for (const item of rows) {
    // Ignore hidden matches entirely. Even a different count would disclose them.
    if (safeMode && assetIsPrivate(item, marks)) continue
    const key = payload(item.原图)
    if (key) prior.add(key)
    names.add(nameOf(item))
  }
  let existing = 0, within = 0, sameName = 0
  const added: T[] = []
  const decisions = incoming.map(item => {
    const key = payload(item.原图)
    if (!key) throw new Error('Missing local image')
    const name = nameOf(item)
    const reason = batch.has(key) ? 'within' : prior.has(key) ? 'existing' : names.has(name) ? 'sameName' : 'new'
    if (reason === 'within') within++
    else if (reason === 'existing') existing++
    else {
      if (reason === 'sameName') sameName++
      added.push(item)
      names.add(name)
    }
    batch.add(key)
    return reason
  })
  return { added, decisions, fresh: added.length, existing, within, sameName }
}
