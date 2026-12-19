import { idbReadMany, idbUpdateMany } from '@/lib/idbStorage'
import { type PersonalArchive, type PersonalCatalog, type PersonalData, PERSONAL_CHANGED, PERSONAL_STORAGE_KEYS, planPersonalImport, type PersonalImportPlan } from '@/lib/personalArchive'

function personalData(values: readonly unknown[]): PersonalData {
  if (values.some(item => item !== undefined && !Array.isArray(item))) {
    throw new Error('Personal archive storage is unreadable')
  }
  return { portrait: values[0] ?? [], costume: values[1] ?? [], pose: values[2] ?? [], drafts: values[3] ?? [] } as PersonalData
}

export async function readPersonalData() {
  return personalData(await idbReadMany(PERSONAL_STORAGE_KEYS))
}

export function importSummary(plan: PersonalImportPlan, previous: PersonalData) {
  return JSON.stringify([plan.added, plan.drafts, plan.duplicates, plan.conflicts, plan.missingRefs, plan.omitted,
    plan.result.portrait.slice(previous.portrait.length).map(item => item.id),
    plan.result.costume.slice(previous.costume.length).map(item => item.id),
    plan.result.pose.slice(previous.pose.length).map(item => item.id),
    plan.result.drafts.slice(previous.drafts.length).map(item => [item.id, [item.draft.recipe.portrait?.id, item.draft.recipe.costume?.id, item.draft.recipe.pose?.id]])])
}

export async function applyPersonalImport(archive: PersonalArchive, catalogue: PersonalCatalog, keepEmpty: boolean, preview: string) {
  const plan = await idbUpdateMany(PERSONAL_STORAGE_KEYS, values => {
    const data = personalData(values)
    const latest = planPersonalImport(data, archive, catalogue, keepEmpty)
    if (importSummary(latest, data) !== preview) throw new Error('Personal items changed after preview')
    const next = [latest.result.portrait, latest.result.costume, latest.result.pose, latest.result.drafts]
    const writes = PERSONAL_STORAGE_KEYS.flatMap((key, i) =>
      next[i].length > ((values[i] as unknown[] | undefined)?.length ?? 0) ? [[key, next[i]] as const] : [])
    return { writes, result: latest }
  })
  window.dispatchEvent(new Event(PERSONAL_CHANGED))
  if (typeof BroadcastChannel !== 'undefined') {
    // Notification is advisory: the IndexedDB transaction already committed.
    try {
      const bus = new BroadcastChannel(PERSONAL_CHANGED)
      try { bus.postMessage(null) } finally { bus.close() }
    } catch { /* Other tabs can still reload the committed data. */ }
  }
  return plan
}
