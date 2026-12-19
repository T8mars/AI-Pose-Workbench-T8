import test from 'node:test'
import assert from 'node:assert/strict'
import { composePlan, itemKey, lineKey, photoSlots, type PhotoPools } from '../src/lib/photoPlan'
import { currentSeries, withoutSeries, baseKey, buildSeries, resolveSeries, validSeries, visibleSeries, type Series, type PhotoSettings } from '../src/lib/photoSeries'
import { defaultFilters, buildPools, indexPools, staleInput, refId } from '../src/lib/photoPools'
import { normalizeReferenceShortcuts } from '../src/lib/referenceShortcuts'
import { defaultArt } from '../src/lib/photoArt'
import type { RecipeState, PortraitItem, CostumeItem, PoseItem } from '../src/types/gallery'

const items=<T>(n:number,prefix:string)=>Array.from({length:n},(_,i)=>({id:prefix+i,原图:prefix+i+'.webp'} as T))
const library={portrait:items<PortraitItem>(1,'f'),costume:items<CostumeItem>(4,'c'),pose:items<PoseItem>(5,'p')}
const pools:PhotoPools=library
const base:RecipeState={portrait:library.portrait[0],costume:library.costume[2],pose:library.pose[4],extraImages:[]}
const locks={portrait:true,costume:false,pose:false}
const settings:PhotoSettings={rounds:20,copies:2,seed:17,mode:'spread',start:'current',serial:false,repeat:false,
  art:defaultArt(),filters:defaultFilters(),lens:{angle:'正面',full:false,real:false,depth:false}}
for(const start of ['current','new','outside']){
  test('4×5 spread: no seam repeats, '+start+' (100 seeds)',()=>{
    const head=start==='outside'?{...base,pose:{...base.pose!,id:'other'}}:base
    const count=start==='new'?19:start==='current'?20:21
    for(let seed=0;seed<100;seed++){
      const rows=composePlan(head,pools,count,seed,'spread',start!=='new',start==='new')
      assert.equal(new Set(rows.map(lineKey)).size,count)
      if(start==='new')assert.ok(!rows.some(r=>lineKey(r)===lineKey(head)))
      else assert.equal(lineKey(rows[0]),lineKey(head))
      rows.forEach((r,i)=>{
        assert.equal(r.portrait,base.portrait)
        if(i)for(const k of ['costume','pose'] as const)assert.notEqual(r[k]?.id,rows[i-1][k]?.id)
      })
    }
  })
}
test('duplicate IDs do not inflate capacity, ordered list honors click order and flags missing items',()=>{
  const filters=defaultFilters(),stars=normalizeReferenceShortcuts()
  const data={...library,costume:[...library.costume,...library.costume]}
  assert.equal(buildPools(base,data,filters,locks,stars).pools.costume.length,4)
  const a=library.costume[2],b=library.costume[0]
  filters.costume.scope='chosen'
  filters.costume.chosen=[refId(a),'unavailable',refId(b),refId(a)]
  const result=buildPools(base,data,filters,locks,stars)
  assert.deepEqual(result.missing,['costume'])
  assert.deepEqual(result.pools.costume,[a,b])
})
test('indexed validation catches recycled IDs with replaced sources and missing unlocked references',()=>{
  const index=indexPools(pools)
  assert.equal(staleInput(base,base,locks,index,false),false)
  for(const k of photoSlots){
    const swap={...base,[k]:{...base[k],原图:'replacement'}}
    for(const first of [true,false])assert.equal(staleInput(swap,base,locks,index,first),true)
  }
  assert.ok(staleInput({...base,pose:null},base,locks,index,false))
})
const card:Series={id:'local',name:'4x5',date:1,base:baseKey(base),locks,settings,rows:buildSeries(base,pools,settings,locks)
 .map((r,i)=>({keys:photoSlots.map(k=>itemKey(r.recipe[k])),selected:true,queued:i===1,pinned:r.pinned,note:'shot '+i}))}
test('malformed series do not hide good cards or enter the restore loop',()=>{
  const invalid=[null,{},[],{...card,locks:null},{...card,rows:[null]},{...card,rows:card.rows.map(r=>({...r,note:6}))},
    ...[{seed:-1},{rounds:0},{copies:3},{copies:Infinity},{repeat:true},{groupSeed:2**32},{filters:{}},{lens:1}].map(o=>({...card,settings:{...settings,...o}}))]
  assert.deepEqual(visibleSeries([...invalid,card]),[card])
  assert.deepEqual(visibleSeries({}),[])
  for(const entry of invalid)assert.throws(()=>resolveSeries(entry as Series,base,pools),/损坏/)
  assert.ok(validSeries({...card,rows:[]}))
})
test('series round-trip preserves valid pins and notes, queued rows never become selected',()=>{
  const rows=resolveSeries(card,base,pools)
  assert.equal(rows.length,20)
  assert.ok(rows[0].pinned)
  assert.equal(rows[1].note,'shot 1')
  assert.ok(rows[1].queued&&!rows[1].selected)
  assert.equal(new Set(rows.map(r=>lineKey(r.recipe))).size,20)
  assert.throws(()=>resolveSeries(card,{...base,portrait:null},pools),/参考已更改/)
  assert.throws(()=>resolveSeries(card,base,{...pools,pose:[base.pose]}),/删除/)
})

test('seed input rejects lossy coercion in first-only, normal and repeated plans; both uint32 limits work',()=>{
  for(const seed of [-1,1.5,4294967296,NaN,Infinity]){
    assert.throws(()=>composePlan(base,pools,1,seed,'spread',true),/种子/)
    for(const repeat of [true,false])assert.throws(()=>buildSeries(base,pools,{...settings,repeat,seed},locks),/种子/)
  }
  for(const seed of [0,4294967295]){
    const first=composePlan(base,pools,20,seed,'spread',true)
    assert.deepEqual(first,composePlan(base,pools,20,seed,'spread',true))
    assert.equal(new Set(first.map(lineKey)).size,20)
  }
})
test('a series cannot replace switches with truthy strings or supply an unrenderable date',()=>{
  assert.equal(validSeries({...card,date:Number.MAX_VALUE}),false)
  for(const key of ['requirePortrait','rebuild']){
    const flags=(value:unknown)=>({...card,settings:{...card.settings,[key]:value}})
    assert.equal(validSeries(flags('false')),false)
    assert.equal(validSeries(flags(false)),true)
  }
})

test('advanced references are order independent for workflow nodes, no raw image or endpoint goes on shelf',()=>{
  const extra={id:'e',name:'aux',url:'data:image/private'}
  const first={...base,extraImages:[extra],workflowImagesIdentity:'https://private.example.test',
    workflowImages:{b:extra,a:{...extra,id:'two'}},characterAngles:{portraitId:'f0',views:[{kind:'side' as const,png:'secret-pixels'}]}}
  const signature=baseKey(first)
  assert.doesNotMatch(signature,/private|secret-pixels/)
  assert.equal(signature,baseKey({...first,workflowImages:{a:first.workflowImages.a,b:extra}}))
  const advanced={...card,base:signature}
  assert.equal(resolveSeries(advanced,first,pools).length,20)
  for(const edit of [
    {extraImages:[{...extra,role:'character_sheet' as const}]},
    {workflowImagesIdentity:'other'},
    {workflowImages:{a:extra,b:first.workflowImages.a}},
    {characterAngles:{portraitId:'f0',views:[{kind:'side' as const,png:'changed'}]}},
    {characterAngles:{portraitId:'f0',views:[{kind:'side' as const,png:'secret-pixels',enabled:false as const}]}}
  ])assert.throws(()=>resolveSeries(advanced,{...first,...edit},pools),/更改/)
})
test('a moving slot cannot use the excluded base; locked slots and a deliberate current first row can',()=>{
  const outside={...pools,portrait:[],pose:pools.pose.slice(0,4)}
  const one:Series={...card,settings:{...settings,rounds:1},rows:[{...card.rows[0],pinned:false}]}
  assert.ok(resolveSeries(one,base,outside)[0].pinned)
  assert.throws(()=>resolveSeries({...one,settings:{...one.settings,start:'pool'}},base,outside),/当前范围/)
  assert.throws(()=>resolveSeries({...one,rows:[card.rows[1]]},base,pools),/当前范围/)
})
test('restore respects material exclusions, uniqueness and explicit repeat mode',()=>{
  const pair={...card,settings:{...settings,rounds:2},rows:[card.rows[0],card.rows[0]]}
  assert.throws(()=>resolveSeries(pair,base,pools),/重复/)
  assert.throws(()=>resolveSeries({...card,settings:{...settings,start:'new'}},base,pools),/已排除/)
  assert.throws(()=>resolveSeries({...card,settings:{...settings,mode:'distinct'}},base,pools),/重复/)
  assert.equal(resolveSeries({...pair,settings:{...pair.settings,repeat:true},locks:{portrait:true,pose:true,costume:true}},base,pools).length,2)
})
test('stale or duplicate cards cannot overwrite changes or remove their neighbors',()=>{
  const changed={...card,name:'changed'}
  const other={...card,id:'other'}
  assert.deepEqual(visibleSeries([card,other,changed]),[other])
  assert.deepEqual(withoutSeries([other,structuredClone(card)],card),[other])
  for(const list of [[changed],[other],[card,changed]]){
    assert.throws(()=>currentSeries(visibleSeries(list),card),/系列卡已更改/)
    assert.throws(()=>withoutSeries(list,card),/系列卡已更改/)
  }
  assert.equal(validSeries({...card,settings:{...settings,lens:{...settings.lens,angle:'wrong'}}}),false)
  assert.equal(validSeries({...card,name:'  '}),false)
})
