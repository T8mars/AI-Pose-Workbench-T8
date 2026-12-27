import test from 'node:test'
import assert from 'node:assert/strict'
import { openIssues, repairList, reviewChange, readReviews, reviewKey, reviewMatches, type Reviews } from '../src/lib/photoSurvey'
import type { GenerationHistoryItem } from '../src/types/gallery'

const source = {id:'test-photo', createdAt:5} as GenerationHistoryItem
const key = reviewKey(source)
const face = {x:0.4, y:0.1, width:0.08, height:0.1}
const hand = {x:0.2, y:0.45, width:0.04, height:0.04}
const shoe = {x:0.4, y:0.8, width:0.12, height:0.05}

test('three independent areas, cap, select, mark done, clear one, undo and pass/unpass across reload', () => {
  let marks = reviewChange({},source,{append:face,kind:'face'})
  marks = reviewChange(marks,source,{append:hand,kind:'hand'})
  marks = reviewChange(marks,source,{append:shoe,kind:'shoe'})
  assert.throws(()=>reviewChange(marks,source,{append:shoe,kind:'shoe'}))
  assert.deepEqual(repairList(marks[key]).points.map(p=>p.box), [face,hand,shoe])
  assert.deepEqual(openIssues(marks[key]), ['face','limbs'])
  const select = reviewChange(marks,source,{point:1,action:'choose'})
  assert.deepEqual(select[key].box,hand)
  const done = reviewChange(select,source,{point:1,action:'toggle'})
  assert.deepEqual(done[key].points?.map(p=>p.done), [false,true,false])
  const shorter = reviewChange(done,source,{point:0,action:'delete'})
  assert.deepEqual(openIssues(shorter[key]), ['limbs'])
  const restored = reviewChange(shorter,source,{restore:done[key]})
  assert.deepEqual(restored,done)
  const passed = reviewChange(restored,source,'pass')
  assert.equal(passed[key].box,undefined)
  assert.equal(reviewMatches('pass',source,passed[key]),true)
  assert.equal(reviewMatches('limbs',source,passed[key]),false)
  const reloaded = readReviews(JSON.parse(JSON.stringify(passed)))
  assert.deepEqual(reviewChange(reloaded,source,'pass'), done)
})

test('old single box remains editable; invalid data, unknown fields, unrelated marks and text are not imported', () => {
  const old: Reviews = { [key]: {issues:['face'],box:face} }
  const next = reviewChange(old,source,{append:shoe,kind:'shoe'})
  assert.equal(next[key].points?.length,2)
  const json = JSON.parse(JSON.stringify(next))
  json[key].points[0].apiKey = 'should-not-persist'
  json[key].points[0].box.hidden = 'should-not-persist'
  json[key].points.push({kind:'unknown',box:face})
  json[key].active = 9
  const clean = readReviews(json)
  assert.doesNotMatch(JSON.stringify(clean),/should-not-persist|unknown/)
  assert.deepEqual(clean[key].box,face)
  assert.deepEqual(old[key],{issues:['face'],box:face})
})
