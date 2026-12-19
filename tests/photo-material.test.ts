import test from 'node:test'
import assert from 'node:assert/strict'
import type { PoseItem, CostumeItem, PortraitItem, RecipeState } from '../src/types/gallery'
import { combinationKey, composePlan, itemKey, lineKey, materialKey, pickPoses, planLimit,
  rerollCell, type PhotoPools, type PhotoRow } from '../src/lib/photoPlan'
import { indexPools, staleInput } from '../src/lib/photoPools'

const base:RecipeState={
  portrait:{id:'face'} as PortraitItem,
  costume:{id:'shirt',服装名称:'蓝色衬衫',selectedView:'back'} as CostumeItem,
  pose:{id:'P0',体系:'标准',姿势编号:'P0',角度:'正面',useDepth:false} as PoseItem,
  extraImages:[],
}
const poses=Array.from({length:5},(_,i)=>({...base.pose!,id:'P'+i,姿势编号:'P'+i,useDepth:true}))
const pool:PhotoPools={portrait:[base.portrait],costume:[base.costume],pose:poses}
const locks={portrait:true,costume:true,pose:false}
test('all planning modes: changing white pose to depth never counts as a new pairing',()=>{
  for(const mode of ['spread','distinct','ordered','shuffle'] as const){
    assert.equal(planLimit(base,pool,mode,'new',locks),4)
    assert.equal(planLimit(base,pool,mode,'current',locks),5)
    for(let seed=0;seed<100;seed++){
      const rows=composePlan(base,pool,4,seed,mode,false,true)
      assert.equal(new Set(rows.map(combinationKey)).size,4)
      assert.ok(rows.every(row=>row.pose!.useDepth&&row.pose!.id!==base.pose!.id))
      const first=composePlan(base,pool,5,seed,mode,true)
      assert.equal(new Set(first.map(r=>r.pose!.id)).size,5)
      assert.equal(first[0].pose?.useDepth,false)
      assert.ok(first.slice(1).every(row=>row.pose?.useDepth))
    }
  }
})
test('front/back of one costume count once while exact rendering and source identity still survive',()=>{
  const front={...base.costume!,selectedView:'front',source:'gia'} as CostumeItem
  const other={...front,id:'other'}
  const alternative={...base,costume:front}
  assert.notEqual(lineKey(base),lineKey(alternative))
  assert.equal(combinationKey(base),combinationKey(alternative))
  assert.notEqual(materialKey(front),materialKey({...front,source:'upload'}))
  const clothes={...pool,pose:[base.pose],costume:[front,other]}
  assert.equal(planLimit(base,clothes,'spread','new',{...locks,pose:true,costume:false}),1)
  const rows=composePlan(base,clothes,2,3,'distinct',true)
  assert.equal(rows[0].costume?.selectedView,'back')
  assert.equal(rows[1].costume?.id,'other')
})
test('manual reroll cannot reintroduce an excluded or pinned identity through its alternate rendering',()=>{
  const row:PhotoRow={recipe:{...base,pose:poses[1]},queued:false,pinned:false,selected:true,note:''}
  const pinned={...row,recipe:base,pinned:true}
  assert.throws(()=>rerollCell([row],0,'pose',[poses[0]],2,false,base),/没有可换/)
  assert.throws(()=>rerollCell([pinned,row],1,'pose',[poses[0]],2,true),/没有可换/)
  const changed=rerollCell([pinned,row],1,'pose',[poses[0],poses[3]],2,true)
  assert.equal(changed.rows[1].recipe.pose?.id,'P3')
  assert.equal(changed.rows[0],pinned)
})
test('identity comparison cannot replace an exact stored pose or bypass stale input detection',()=>{
  const depth={...base,pose:poses[0]}
  assert.notEqual(itemKey(base.pose),itemKey(depth.pose))
  assert.equal(staleInput(base,base,locks,indexPools(pool),false),true)
  assert.equal(staleInput(base,base,locks,indexPools(pool),true),false)
  assert.equal(staleInput(depth,base,locks,indexPools(pool),false),false)
  assert.equal(staleInput(depth,base,locks,indexPools(pool),true),true)
})
test('all angles deduplicate a display toggle, but not distinct sources, cameras or imported pose files',()=>{
  const side={...poses[0],id:'side',角度:'侧面'}
  const custom={...poses[0],source:'upload' as const}
  const output=pickPoses([base.pose!,poses[0],side,custom],'*',true)
  assert.equal(output.length,3)
  assert.equal(output.find(x=>x.source==='upload')?.useDepth,false)
  assert.equal(pickPoses([custom,{...custom,id:'b'}],'正面',false).length,2)
})
