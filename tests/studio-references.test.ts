import { test } from 'node:test'
import assert from 'node:assert/strict'
import { uploadedReferences } from '../src/lib/recipeImages'
import { insertReferenceToken, renderReferencePrompt } from '../src/lib/referenceRoles'
import { moveExtraReference, referenceNumberChanges, requestReferencePlan } from '../src/lib/requestReferences'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { RecipeState } from '../src/types/gallery'

const role = '[[ref:portrait]]'
const pose = '[[ref:pose]]'
const config = { ...DEFAULT_API_CONFIG, activeProvider: 'gpt' as const }
const recipe: RecipeState = {
  ...uploadedReferences('参考', '/local.png', 1, 1, 1),
  extraImages: [
    { id: 'a', name: '同名', url: '/a.png' },
    { id: 'b', name: '同名', url: '/b.png' },
  ],
}

test('inserting within a role token keeps both markers atomic and returns the correct caret', () => {
  const source = '图2' + role + '背景'
  for (let offset = 1; offset < role.length; offset++) {
    const result = insertReferenceToken(source, 'pose', 2 + offset, 2 + offset)
    assert.deepEqual(result, { text: '图2' + role + pose + '背景', caret: 2 + role.length + pose.length })
    assert.equal(renderReferencePrompt(config, recipe, result.text).text, '图2图1图3背景')
  }
  assert.equal(insertReferenceToken(source, 'pose', 2, 2).text, '图2' + pose + role + '背景')
})

test('replacing a partial marker selection cannot leave dangling marker fragments', () => {
  const source = '图2' + role + '背景' + pose + '视角'
  const result = insertReferenceToken(source, 'costume', 4, source.length - 5)
  assert.equal(result.text, '图2[[ref:costume]]视角')
  assert.equal(renderReferencePrompt(config, recipe, result.text).text, '图2图2视角')
})

test('ordering ordinary attachments updates numbered warnings and the sheet but preserves stable roles', () => {
  const anchor = (value: RecipeState) => ({ provider: 'gpt' as const, refs: requestReferencePlan(value, true) })
  const previous = anchor(recipe)
  const moved = moveExtraReference(recipe, 'b', -1)
  assert.deepEqual(moved.extraImages?.map(item => item.id), ['b', 'a'])
  assert.deepEqual(recipe.extraImages?.map(item => item.id), ['a', 'b'])
  assert.deepEqual(referenceNumberChanges([1, 2, 3, 4, 5, 6], anchor(moved), previous).map(change => change.number), [4, 5, 6])
  assert.equal(renderReferencePrompt(config, moved, role + pose).text, '图1图3')
  assert.deepEqual(moveExtraReference(moved, 'b', 1), recipe)
})

test('reorder ignores stale or out-of-range commands and protected edit or character references', () => {
  assert.equal(moveExtraReference(recipe, 'gone', 1), recipe)
  assert.equal(moveExtraReference(recipe, 'a', -1), recipe)
  assert.equal(moveExtraReference(recipe, 'b', 1), recipe)
  const edit: RecipeState = { ...recipe, editBranch: { target: 'extra', parentId: 'p', referenceId: 'a', restricted: false } }
  const sheet: RecipeState = { ...recipe, extraImages: [{ ...recipe.extraImages![0], role: 'character_sheet' }, recipe.extraImages![1]] }
  for (const value of [edit, sheet]) assert.equal(moveExtraReference(value, 'a', 1), value)
})
