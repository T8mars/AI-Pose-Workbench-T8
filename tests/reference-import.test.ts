import assert from 'node:assert/strict'
import test from 'node:test'
import { planReferenceImport } from '../src/lib/referenceImport'
import { customReference, type ReferenceKind } from '../src/lib/recipeImages'

for (const kind of ['portrait', 'costume', 'pose'] as ReferenceKind[]) {
  const row = (name: string, value: number) => customReference(kind, name,
    'data:image/png;base64,' + Buffer.from([value, 0, 1]).toString('base64'), 4, 4, 3)
  test(kind + ' / import compares full content and never merges IDs or discloses hidden matches', () => {
    const before = [row('old', 1), row('secret', 2)]
    const marks = { ['asset:' + before[1].id]: true as const }
    const input = [row('renamed', 1), row('old', 3), row('same', 3), row('secret', 2)]
    const result = planReferenceImport(before, input, true, marks)
    assert.deepEqual(result, planReferenceImport(before.slice(0, 1), input, true, {}))
    assert.deepEqual(result.decisions, ['existing', 'sameName', 'within', 'new'])
    assert.deepEqual(result.added, [input[1], input[3]])
    assert.equal(result.sameName, 1)
    assert.equal(planReferenceImport(before, input, false, marks).existing, 2)
    const retry = planReferenceImport([...before, ...result.added], input, true, marks)
    assert.equal(retry.fresh, 0)
    assert.notDeepEqual(retry.decisions, result.decisions)
    assert.equal(new Set([...before, ...input].map(i => i.id)).size, 6)
  })
}
