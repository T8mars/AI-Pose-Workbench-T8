import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPersonalZip, planPersonalImport, readPersonalZip, type PersonalData } from '../src/lib/personalArchive'
import { editorOptions, withEditorOptions } from '../src/lib/studioDraft'
import { customReference } from '../src/lib/recipeImages'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'

const empty: PersonalData = { portrait: [], costume: [], pose: [], drafts: [] }
async function roundTrip(inputMode?: 'i2i' | 't2i') {
  const options = editorOptions({ ...DEFAULT_API_CONFIG, activeProvider: 'comfyui',
    comfyuiParams: { ...DEFAULT_API_CONFIG.comfyuiParams, inputMode } }, true)
  const draft = { id: 'portable', name: 'Ａ   测试', updatedAt: 9, revision: 1, bytes: 10,
    draft: { recipe: { portrait: null, costume: null, pose: null }, prompt: '海边', options } }
  const selection = { portrait: new Set<string>(), costume: new Set<string>(), pose: new Set<string>(), drafts: new Set([draft.id]) }
  const result = await buildPersonalZip({ ...empty, drafts: [draft] }, selection)
  return readPersonalZip(result.blob)
}

test('personal ZIP preserves both Comfy input modes on matching workflows and accepts older drafts with no mode', async () => {
  for (const mode of ['t2i', 'i2i', undefined] as const) {
    const archive = await roundTrip(mode)
    const saved = planPersonalImport(empty, archive, empty).result.drafts[0].draft.options
    assert.ok(saved.parameters?.comfyui?.workflowId)
    assert.equal(saved.parameters.comfyui.inputMode, mode)
    assert.ok(!Object.hasOwn(saved.parameters.comfyui, 'workflowJson'))
    if (mode) assert.equal(withEditorOptions(DEFAULT_API_CONFIG, saved).comfyuiParams.inputMode, mode)
  }
})

test('personal draft import uses the shelf naming rules for legacy whitespace, duplicates and over-limit labels', async () => {
  const archive = await roundTrip()
  const original = planPersonalImport(empty, archive, empty).result.drafts[0]
  assert.equal(original.name, 'A 测试')
  const current = { ...empty, drafts: [{ ...original, id: 'local', name: 'a 测试' }] }
  for (const name of ['Ａ   测试', 'a\u200b 测试', '🌿'.repeat(41), '\u200b']) {
    archive.manifest.drafts[0].name = name
    const plan = planPersonalImport(current, archive, empty)
    assert.equal(plan.conflicts, 1)
    assert.equal(plan.drafts, 0)
    assert.deepEqual(plan.result.drafts, current.drafts)
  }
})

test('matching pixels cannot silently attach an incompatible 3D pose output or angle to a draft', async () => {
  const archive = await roundTrip()
  const pose = { ...customReference('pose', '定稿', 'data:image/png;base64,AA==', 1, 1, 1),
    pose3dOutput: 'skeleton' as const, 角度: '侧面' }
  archive.manifest.assets.push({ kind: 'pose', id: pose.id, name: '定稿', sha256: '0'.repeat(64) })
  archive.items = new Map([['pose:' + pose.id, pose]])
  archive.manifest.drafts[0].refs.pose = { type: 'personal', id: pose.id }
  const same = planPersonalImport({ ...empty, pose: [pose] }, archive, empty)
  assert.equal(same.duplicates, 1)
  assert.equal(same.result.drafts[0].draft.recipe.pose?.pose3dOutput, 'skeleton')
  for (const local of [{ ...pose, 角度: '仰视' }, { ...pose, pose3dOutput: 'depth' as const }]) {
    const current = { ...empty, pose: [local] }
    const plan = planPersonalImport(current, archive, empty)
    assert.deepEqual([plan.conflicts, plan.missingRefs, plan.drafts], [1, 1, 0])
    const allow = planPersonalImport(current, archive, empty, true)
    assert.equal(allow.result.drafts[0].draft.recipe.pose, null)
    assert.equal(allow.result.pose[0], local)
  }
})
