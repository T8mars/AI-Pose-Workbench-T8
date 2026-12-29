import { test } from 'node:test'
import assert from 'node:assert/strict'
import { directorReview, directorLocks, changedFixedSlot } from '../src/lib/directorReview'
import { DEFAULT_API_CONFIG, previewApiSettings, saveApiSettings } from '../src/store/studioConfig'
import { noLocks } from '../src/lib/photoPlan'
import type { RecipeState } from '../src/types/gallery'

const recipe = (i: number) => ({
  portrait:{id:'person',原图:'p.png'},
  characterAngles:{portraitId:'person',views:[{kind:'side',png:'s.png'}]},
  costume:{id:'dress',selectedView:i%2?'front':'back',服装名称:'blue'},
  pose:{id:'pose'+i,体系:i>4?'b':'a',姿势编号:'P9',角度:i%2?'正面':'俯视'},
}) as RecipeState
const rows = Array.from({length:8},(_,i)=>({i,recipe:recipe(i),selected:true,queued:false}))

test('review groups use the system and action, not just the short ID; views are not outfits',()=>{
  const review=directorReview(rows,[],2,3,false)
  assert.deepEqual(review.refs.map(({count,views,jump})=>[count,views,jump]),[[1,1,undefined],[1,2,2],[2,8,6]])
  assert.equal(review.total,16)
  assert.equal(review.sending,3)
  assert.equal(review.left,13)
  assert.deepEqual(review.end,{round:2,copy:1})
  assert.equal(directorReview(rows,[],2,3,true).sending,0)
  assert.equal(directorReview(rows,[],2,null,false).sending,0)
})

test('light mismatch survives a partial selection, skips occupied and missing shots and keeps original numbers',()=>{
  const chosen = rows.map(r=>({...r,selected:[0,1,4].includes(r.i),queued:r.i===6,missing:r.i===7?['pose' as const]:[]}))
  const report = directorReview(chosen,[2,3,4,7,8],2,5,false)
  assert.deepEqual(report.unselected,[3,4])
  assert.deepEqual(report.other,[1,5])
  assert.deepEqual(report.end,{round:5,copy:1})
  assert.deepEqual(report.light.map(r=>r.i+1),[2,3,4])
  assert.equal(directorReview(rows.map(r=>({...r,issue:r.i===0?'missing':undefined})),[],2,3,false).sending,0)
})

test('director presets never release master locks or drop supplemental portrait views',()=>{
  const master={...noLocks,portrait:true}
  assert.deepEqual(directorLocks(master,{...noLocks,pose:true}),{portrait:true,costume:false,pose:true})
  assert.equal(changedFixedSlot(recipe(0),recipe(1),master),undefined)
  assert.equal(changedFixedSlot(recipe(0),{...recipe(1),characterAngles:undefined},master),'portrait')
  assert.equal(changedFixedSlot(recipe(0),recipe(1),{...noLocks,costume:true}),'costume')
  assert.deepEqual(master,{...noLocks,portrait:true})
})

test('applying an endpoint cannot silently save another tab or its transient proxy/key edits',()=>{
  const before = structuredClone(DEFAULT_API_CONFIG)
  before.activeProvider='gpt'
  before.useProxy=false
  const cn=previewApiSettings(before,'runninghub-cn',{endpoint:{apiKey:'sample-A'},useProxy:false})
  const global=previewApiSettings(before,'runninghub-global',{endpoint:{apiKey:'sample-B'}})
  assert.equal(cn.useProxy,true)
  assert.equal(before.activeProvider,'gpt')
  assert.equal(before.providers['runninghub-cn'].apiKey,'')
  assert.equal(global.providers['runninghub-cn'].apiKey,'')
  const data=new Map<string,string>()
  const result=saveApiSettings(global,undefined,{setItem:(k,v)=>{data.set(k,v)},getItem:k=>data.get(k)??null})
  assert.ok(result.ok)
  assert.equal(result.config.providers['runninghub-global'].apiKey,'sample-B')
  assert.equal(result.config.providers['runninghub-cn'].apiKey,'')
  assert.equal(result.config.activeProvider,'runninghub-global')
  assert.equal(before.useProxy,false)
})
