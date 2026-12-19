import {test} from 'node:test'
import assert from 'node:assert/strict'
import { composePlan, lineKey, photoCapacity, pickPoses, rerollCell, type PhotoPools } from '../src/lib/photoPlan'
import { defaultFilters, buildPools, accessible } from '../src/lib/photoPools'
import { buildSeries, type PhotoSettings } from '../src/lib/photoSeries'
import { normalizeReferenceShortcuts } from '../src/lib/referenceShortcuts'
import type { PortraitItem,PoseItem,CostumeItem,RecipeState } from '../src/types/gallery'
import { defaultArt } from '../src/lib/photoArt'

const sequence=<T>(count:number,f:(i:number)=>T)=>Array.from({length:count},(_,i)=>f(i))
const catalog={portrait:sequence(5,i=>({id:'f'+i} as PortraitItem)),
  costume:sequence(12,i=>({id:'c'+i,分类:i%2?'春季穿搭':'秋季穿搭',服装名称:'套装 '+i} as CostumeItem)),
  pose:sequence(12,i=>({id:'p'+i,体系:'全身单人・标准系',姿势编号:'P'+i,角度:'正面'} as PoseItem))}
const base:RecipeState={portrait:catalog.portrait[0],costume:catalog.costume[0],pose:catalog.pose[0],extraImages:[{id:'ref',url:'test.png',name:'guide'}]}
const locks={portrait:true,costume:false,pose:false}
const pools:PhotoPools={portrait:[base.portrait],costume:catalog.costume.slice(0,4),pose:catalog.pose.slice(0,5)}
const opts:PhotoSettings={filters:defaultFilters(),lens:{angle:'正面',depth:false,full:true,real:true},start:'pool',serial:false,
  rounds:20,copies:2,seed:233,mode:'spread',repeat:false,art:defaultArt()}
test('one identity, 4 × 5 covers every pairing with no adjacent repeat, without changing source or extras',()=>{
  const rows=composePlan(base,pools,20,233,'spread',false)
  assert.equal(new Set(rows.map(lineKey)).size,20)
  assert.deepEqual(rows,composePlan(base,pools,20,233,'spread',false))
  rows.forEach((r,i)=>{
    assert.equal(r.portrait,base.portrait);assert.equal(r.extraImages,base.extraImages)
    if(i>0){assert.notEqual(r.costume,rows[i-1].costume);assert.notEqual(r.pose,rows[i-1].pose)}
  })
  assert.equal(base.costume?.id,'c0')
  assert.equal(photoCapacity(pools,'distinct'),4)
  assert.throws(()=>composePlan(base,pools,21,1,'spread',false))
})
test('all two and three dimensional products up to 100 distinct rows; unequal lengths and shared factors',()=>{
  for(let a=1;a<=5;a++)for(let b=1;b<=10;b++)for(let c=1;c<=10;c++){
    const n=Math.min(100,a*b*c)
    const p={portrait:catalog.portrait.slice(0,a),costume:catalog.costume.slice(0,b),pose:catalog.pose.slice(0,c)}
    for(const mode of ['spread','shuffle'] as const)assert.equal(new Set(composePlan(base,p,n,112,mode,false).map(lineKey)).size,n)
  }
})
test('includes current once or excludes it, and keeps ordered input intact',()=>{
  assert.throws(()=>composePlan(base,pools,20,233,'shuffle',false,true))
  for(const mode of ['spread','shuffle'] as const){
    assert.ok(composePlan(base,pools,19,233,mode,false,true).every(r=>lineKey(r)!==lineKey(base)))
    const same=composePlan(base,pools,20,888,mode,true)
    assert.deepEqual(same[0],base);assert.equal(new Set(same.map(lineKey)).size,20)
  }
  assert.deepEqual(composePlan(base,pools,5,2,'ordered',false).map(r=>r.pose?.id),['p0','p1','p2','p3','p4'])
})
test('fixed image vs uploaded custom library and favorites, ordered picks fail closed on deleted IDs',()=>{
  const filter=defaultFilters(), star=normalizeReferenceShortcuts()
  filter.costume.scope='starred'
  star.costume.starred=[{id:'c7',source:'builtin'},{id:'c8',source:'custom'}]
  filter.pose.scope='chosen';filter.pose.chosen=['builtin:p4','builtin:p1','builtin:p20']
  const result=buildPools(base,catalog,filter,locks,star)
  assert.deepEqual(result.pools.costume.map(x=>x?.id),['c7'])
  assert.deepEqual(result.pools.pose.map(x=>x?.id),['p4','p1'])
  assert.deepEqual(result.missing,['pose'])
  assert.equal(accessible(catalog.pose[0],false,{'asset:p0':true}),false)
  assert.equal(accessible({...catalog.costume[0],敏感:true},true,{}),false)
  assert.equal(pickPoses([...catalog.pose,...catalog.pose],'正面',true).length,12)
})
test('pinned and sent rows never move; swaps remain unique when all 20 pairs are used',()=>{
  const rows=buildSeries(base,pools,opts,locks)
  rows[0].pinned=true;rows[1].queued=true
  assert.throws(()=>rerollCell(rows,0,'costume',pools.costume,1))
  assert.throws(()=>rerollCell(rows,1,'pose',pools.pose,1))
  const x=rerollCell(rows,2,'pose',pools.pose,1)
  assert.ok(x.exchange>2)
  assert.equal(x.rows[0],rows[0]);assert.equal(x.rows[1],rows[1])
  assert.equal(new Set(x.rows.map(r=>lineKey(r.recipe))).size,20)
  assert.equal(buildSeries(base,pools,{...opts,repeat:true},locks).length,20)
  assert.throws(()=>buildSeries(base,pools,{...opts,rounds:2.5},locks))
})

test('current first + no repeats retains singleton locked portrait',()=>{
  const rows=buildSeries(base,pools,{...opts,mode:'distinct',start:'current',rounds:4},locks)
  assert.deepEqual(rows[0].recipe,base)
  assert.ok(rows.every(r=>r.recipe.portrait===base.portrait))
  for(const slot of ['pose','costume'] as const)assert.equal(new Set(rows.map(r=>r.recipe[slot]?.id)).size,4)
})
