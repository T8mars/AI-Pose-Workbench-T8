import assert from 'node:assert/strict'
import { test } from 'node:test'
import { historyMediaStatus, recipeHasRestrictedReference } from '../src/lib/generationPrivacy'
import { PERSONAL_FORMAT, planPersonalImport, type PersonalArchive, type PersonalCatalog, type PersonalData } from '../src/lib/personalArchive'
import type { GenerationHistoryItem, PortraitItem, RecipeState } from '../src/types/gallery'
import type { DraftOptions } from '../src/lib/studioDraft'

const base = { portrait: null, costume: null, pose: null } as RecipeState
const example = (snapshot?: GenerationHistoryItem['snapshot'], restricted = false) => ({
  id: 'synthetic', createdAt: 10, recipeSummary: 'fixture', imageUrl: 'data:image/png;base64,AA==',
  provider: 'gpt', model: 'a', prompt: '', snapshot, ...(restricted && { importedWork: { restricted: true } }),
}) as unknown as GenerationHistoryItem

test('safety mode uses known restrictions from both imported works and generation snapshots', () => {
  const snapshot = { recipe: { ...base, costume: { id: 'catalog', 敏感: true } } } as GenerationHistoryItem['snapshot']
  assert.equal(recipeHasRestrictedReference(snapshot?.recipe), true)
  assert.equal(historyMediaStatus(example(snapshot)), 'restricted')
  assert.equal(historyMediaStatus(example(undefined, true)), 'restricted')
  assert.equal(historyMediaStatus(example(undefined)), 'unclassified')
  assert.equal(historyMediaStatus(example({ recipe: base } as GenerationHistoryItem['snapshot'])), 'no-restriction-mark')
})

const portrait = { source: 'upload', id: 'fixture-a', 原图: 'data:image/png;base64,AAAA', 标题: 'Fixture' } as PortraitItem
const empty: PersonalData = { portrait: [], costume: [], pose: [], drafts: [] }
const catalogue: PersonalCatalog = { portrait: [], costume: [], pose: [] }
const options: DraftOptions = { activeProvider: 'gpt', models: { gpt: { model: 'gpt-image-1', customModel: '' } },
  stylePreset: 'test', sendStitchedSheet: false, seedance: {} }
const packageData: PersonalArchive = { manifest: { format: PERSONAL_FORMAT,
  assets: [{ kind: 'portrait', id: portrait.id, name: 'Fixture', sha256: '0'.repeat(64) }], omissions: 0,
  drafts: [{ id: 'd', name: 'fixture draft', timestamp: 10, options, prompt: 'edited',
    refs: { portrait: { type: 'personal', id: portrait.id }, costume: null, pose: null }, omittedRefs: [] }],
}, items: new Map([['portrait:' + portrait.id, portrait]]) }

test('personal import adds selected uploads and drafts without mutating the preview input', () => {
  const plan = planPersonalImport(empty, packageData, catalogue)
  assert.equal(plan.added, 1)
  assert.equal(plan.drafts, 1)
  assert.equal(plan.result.drafts[0].draft.recipe.portrait?.id, 'fixture-a')
  assert.equal(empty.portrait.length, 0)
  const repeated = planPersonalImport(plan.result, packageData, catalogue)
  assert.equal(repeated.added, 0)
  assert.equal(repeated.drafts, 0)
  assert.equal(repeated.duplicates, 1)
})

test('conflict and missing references never overwrite a local item and require explicit empty slots', () => {
  const other = { ...portrait, 原图: 'data:image/png;base64,BBBB' }
  const current = { ...empty, portrait: [other] }
  const skip = planPersonalImport(current, packageData, catalogue)
  assert.equal(skip.conflicts, 1)
  assert.equal(skip.missingRefs, 1)
  assert.equal(skip.drafts, 0)
  const allowEmpty = planPersonalImport(current, packageData, catalogue, true)
  assert.equal(allowEmpty.result.portrait[0].原图, other.原图)
  assert.equal(allowEmpty.drafts, 1)
  assert.equal(allowEmpty.result.drafts[0].draft.recipe.portrait, null)
})
