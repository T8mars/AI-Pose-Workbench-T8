import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import { buildBatchArchive } from '../src/lib/batchArchive'
import {
  canRestoreSurveyRecipe, cropToView, FIT, readReviews, reviewChange, reviewKey, reviewMatches,
  surveyArchive, surveyBox, surveyFrame, surveyGroup, surveyPan, surveySources, surveyZoom,
} from '../src/lib/photoSurvey'
import type { SeedanceBatch } from '../src/lib/seedanceBatch'
import type { GenerationHistoryItem, GenerationSnapshot } from '../src/types/gallery'
import { RUNNINGHUB_APPS } from '../src/lib/runningHubEndpoints'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/X2sAAAAASUVORK5CYII='
function photo(id: string, createdAt = 1): GenerationHistoryItem {
  return { id, createdAt, provider: 'seedance', model: 'fixture', prompt: 'never persist this',
    recipeSummary: 'local title', imageUrl: png, batchId: 'b' }
}

test('survey groups by actual batch, keeps known round numbers, and never guesses legacy linkage', () => {
  const first = photo('a', 5), next = photo('b', 1), other = { ...photo('x'), batchId: 'other' }
  const legacy = { ...photo('legacy'), batchId: undefined }
  const history = [other, legacy, next, first]
  const batch = { id: 'b', items: [{ id: 'job', resultId: 'a' }, { id: 'b' }] } as SeedanceBatch
  assert.deepEqual(surveyGroup(history, next, batch), [first, next])
  assert.deepEqual(surveyGroup(history, next), [next, first])
  assert.deepEqual(surveyGroup(history, legacy), [legacy])
  assert.deepEqual(history, [other, legacy, next, first])
})

test('review flags are local, reversible and independent of retention; pass clears the repair box', () => {
  const source = photo('not-a-public-task-identifier')
  const key = reviewKey(source)
  assert.notEqual(key, reviewKey({ ...source, createdAt: 2 }))
  assert.ok(reviewMatches('pending', source))
  const f = reviewChange(undefined, source, 'face')
  const both = reviewChange(f, source, 'limbs')
  const single = reviewChange(both, source, 'face')
  assert.deepEqual(both[key].issues, ['face', 'limbs'])
  assert.ok(reviewMatches('limbs', source, single[key]))
  assert.ok(reviewMatches('repair', source, single[key]))
  assert.ok(!reviewMatches('retained', source, single[key]))
  assert.ok(reviewMatches('retained', { ...source, retained: true }, single[key]))
  const marked = reviewChange(single, source, { box: { x: 0, y: 0.2, width: 0.2, height: 0.4 } })
  assert.doesNotMatch(JSON.stringify(marked), /never persist|local title|data:image|not-a-public/)
  const pass = reviewChange(marked, source, 'pass')
  assert.ok(reviewMatches('pass', source, pass[key]))
  assert.equal(pass[key].box, undefined)
  assert.ok(!reviewMatches('repair', source, pass[key]))
  assert.deepEqual(reviewChange(pass, source, 'pass'), {})
  assert.deepEqual(reviewChange(f, source, 'face'), {})
})

test('corrupt annotations do not render arbitrary strings, invalid boxes or task IDs', () => {
  const key = reviewKey(photo('a'))
  const invalid = JSON.parse(JSON.stringify({
    task: { issues: ['pose'] }, [key]: { issues: ['typo', 'pose', 'pose'], prompt: 'secret',
      box: { x: -1, y: 5, width: 1, height: 0.2 } },
  }))
  assert.deepEqual(readReviews(invalid), { [key]: { issues: ['pose'] } })
})

test('live retained and hidden reviews survive more than 160 later annotations', () => {
  const retained = { ...photo('keep'), retained: true }
  const hidden = { ...photo('hidden'), privateLocal: true as const }
  let saved = reviewChange(undefined, retained, 'pose')
  saved = reviewChange(saved, hidden, 'face')
  for (let i = 0; i < 170; i++) {
    const next = photo(String(i))
    saved = reviewChange(saved, next, 'pass', [retained, hidden, next])
  }
  assert.deepEqual(saved[reviewKey(retained)].issues, ['pose'])
  assert.deepEqual(saved[reviewKey(hidden)].issues, ['face'])
  assert.equal(Object.keys(saved).length, 160)
})

test('skipped rounds and duplicate shots preserve plan round, while ZIP ordinal matches the submitted batch', () => {
  const item = { ...photo('c'), retained: true }
  const batch = { id: 'b', director: { title: 'test' }, items: [
    { id: 'missing' }, { id: 'b', variant: { summary: '第 8 轮 · 1/2 · sample' } },
    { id: 'c', variant: { summary: '第 8 轮 · 2/2 · sample' } },
  ] } as SeedanceBatch
  const sources = surveySources([item], [batch])
  assert.deepEqual(sources.get('c'), { position: 3, round: 8 })
  assert.equal(surveyArchive([item], {}, sources)[0].position, 3)
  assert.equal(surveyArchive([item, { ...item, id: 'x', batchId: 'other' }], {}, sources)[0].position, 1)
})

test('linked crops use image coordinates despite letterboxing, reverse drag, and different aspect ratios', () => {
  const area = { width: 400, height: 400 }
  const frame = surveyFrame(FIT, area, 0.5)
  assert.deepEqual(frame, { x: 100, y: 0, width: 200, height: 400 })
  const box = surveyBox(frame, { x: 225, y: 125 }, { x: 175, y: 75 })!
  assert.deepEqual(box, { x: 0.375, y: 0.1875, width: 0.25, height: 0.125 })
  const zoom = cropToView(box)
  assert.deepEqual(zoom, { x: 0.5, y: 0.25, zoom: 4 })
  for (const aspect of [0.5, 1, 2]) {
    const linked = surveyFrame(zoom, area, aspect)
    assert.equal(linked.x + linked.width * zoom.x, 200)
    assert.equal(linked.y + linked.height * zoom.y, 200)
  }
  assert.deepEqual(surveyBox(frame, { x: 0, y: 0 }, { x: 400, y: 400 }), { x: 0, y: 0, width: 1, height: 1 })
  assert.equal(surveyBox(frame, { x: 120, y: 0 }, { x: 121, y: 300 }), undefined)
  assert.equal(surveyZoom(zoom, 20).zoom, 8)
  assert.deepEqual(surveyZoom(zoom, 0), FIT)
})

test('a zoomed drag captured outside the card cannot mark unseen pixels', () => {
  const area = { width: 200, height: 200 }
  const frame = surveyFrame({ ...FIT, zoom: 2 }, area, 1)
  const center = { x: 100, y: 100 }
  assert.deepEqual(surveyBox(frame, center, { x: 900, y: 950 }, area),
    { x: 0.5, y: 0.5, width: 0.25, height: 0.25 })
  assert.deepEqual(surveyBox(frame, center, { x: -20, y: -60 }, area),
    { x: 0.25, y: 0.25, width: 0.25, height: 0.25 })
  assert.equal(surveyBox(surveyFrame(FIT, area, 0.5), { x: 10, y: 10 }, { x: 40, y: 100 }, area), undefined)
})

test('zoom to a mark uses spare width or height in letterboxed viewports', () => {
  const area = { width: 400, height: 400 }
  assert.deepEqual(cropToView({ x: 0, y: 0.25, width: 1, height: 0.25 }, area, 0.5),
    { x: 0.5, y: 0.375, zoom: 2 })
  assert.deepEqual(cropToView({ x: 0.25, y: 0, width: 0.25, height: 1 }, area, 2),
    { x: 0.375, y: 0.5, zoom: 2 })
})

test('a single arrow pan moves away from a clamped edge without drifting the other axis', () => {
  const area = { width: 200, height: 200 }
  const edge = { x: 0.05, y: 0.05, zoom: 2 }
  const frame = surveyFrame(edge, area, 1)
  const moved = surveyPan(edge, frame, area, 30, 0)
  assert.equal(moved.y, edge.y)
  assert.equal(surveyFrame(moved, area, 1).x, -30)
})

test('retained survey ZIP preserves group position and excludes private, marked, remote and unchecked results', async () => {
  const rows = ['private', 'flagged', 'remote', 'unkept', 'keep'].map(id => ({ ...photo(id), retained: id !== 'unkept' }))
  rows[0].privateLocal = true
  rows[2].imageUrl = 'https://example.invalid/never-read.png'
  const marks = { 'result:flagged': true } as const
  const entries = surveyArchive(rows, marks)
  assert.deepEqual(entries.map(entry => entry.position), [5])
  const zip = await buildBatchArchive(entries, (url, init) => {
    assert.equal(url, png)
    return fetch(url, init)
  }, marks)
  const files = unzipSync(zip)
  assert.deepEqual(Object.keys(files), ['zzai-05.png'])
  assert.deepEqual(Buffer.from(files['zzai-05.png']), Buffer.from(png.split(',')[1], 'base64'))
})

test('recipe continuation requires supported, non-mask snapshots and local references', () => {
  const item = photo('valid')
  assert.equal(canRestoreSurveyRecipe(item), false)
  item.snapshot = { recipe: { portrait: null, pose: null, costume: null, extraImages: [{ id: 'e', name: 'extra', url: png }] },
    prompt: 'Test', settings: { activeProvider: 'seedance' }, models: {
      seedance: { model: 'zhenzhen-image-gk-v2-edit', customModel: '' },
      'runninghub-cn': { model: RUNNINGHUB_APPS['runninghub-cn'].appId, customModel: '' },
    } } as GenerationSnapshot
  assert.ok(canRestoreSurveyRecipe(item))
  assert.equal(canRestoreSurveyRecipe({ ...item, privateLocal: true }), false)
  assert.equal(canRestoreSurveyRecipe({ ...item, snapshot: { ...item.snapshot, models: undefined! } }), false)
  assert.equal(canRestoreSurveyRecipe({ ...item, snapshot: { ...item.snapshot, prompt: undefined! } }), false)
  item.snapshot.settings.activeProvider = 'comfyui'
  assert.equal(canRestoreSurveyRecipe(item), false)
  item.snapshot.settings.activeProvider = 'runninghub-cn'
  assert.ok(canRestoreSurveyRecipe(item))
  item.snapshot.recipe.extraImages![0].url = 'https://example.invalid/image.png'
  assert.equal(canRestoreSurveyRecipe(item), false)
  item.snapshot.recipe.extraImages![0].url = png
  item.snapshot.recipe.editBranch = { target: 'extra' } as NonNullable<GenerationSnapshot['recipe']['editBranch']>
  assert.equal(canRestoreSurveyRecipe(item), false)
  item.snapshot.recipe.editBranch = { target: 'mask' } as NonNullable<GenerationSnapshot['recipe']['editBranch']>
  assert.equal(canRestoreSurveyRecipe(item), false)
})
