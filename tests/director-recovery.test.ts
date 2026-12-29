import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultArt,setArtChoice } from '../src/lib/photoArt'
import { baseKey,buildSeries,resolveSeries,rowKeys,validSeries,type PhotoSettings,type Series } from '../src/lib/photoSeries'
import { defaultFilters,available,type Catalog } from '../src/lib/photoPools'
import { itemKey,type PhotoRow } from '../src/lib/photoPlan'
import { batchLight,compactRounds,roundNumbers } from '../src/lib/shotBatch'
import { decodeCheckpoint,encodeCheckpoint,makeCheckpoint,recoverCard,differentShots } from '../src/lib/shotRecovery'
import { reuseShots } from '../src/lib/reuseShots'
import { resumeRows } from '../src/lib/shootProgress'
import type { RecipeState,PoseItem } from '../src/types/gallery'
import { uploadedReferences } from '../src/lib/recipeImages'

const {portrait,costume}=uploadedReferences('private-customer','data:image/png;base64,NNNN',1,1,3)
const poses=Array.from({length:30},(_,i):PoseItem=>({
  姿势名称:'动作'+i,姿势编号:'P'+(400+i),体系:'全身单人・标准系',角度:i%2?'俯视':'正面',分类:'坐姿',检索:'',id:'test_'+i,
  原图:'img/pose'+i+'.webp',缩略图:'thumbs/x.webp',
}))
const catalog:Catalog={portrait:[portrait],costume:[costume],pose:poses}
const base:RecipeState={portrait,costume,pose:poses[0],extraImages:[]}
const opts:PhotoSettings={rounds:20,copies:2,seed:11,start:'pool',mode:'distinct',repeat:false,serial:false,
  filters:defaultFilters(),art:defaultArt(),lens:{angle:'*',full:true,real:false,depth:true},uniqueActions:true}
const pools=available(catalog,opts.lens)
const locks={portrait:true,costume:true,pose:false}
const rows=buildSeries(base,pools,opts,locks)
const planId=crypto.randomUUID()
function saved(plan=rows,settings=opts):Series{
  return {base:baseKey(base),name:'private client',id:crypto.randomUUID(),planId,settings,locks,date:1,
    rows:plan.map(({recipe,...r})=>({...r,keys:rowKeys({...r,recipe})}))}
}
test('round selection uses inclusive sheet numbers, never a filtered index',()=>{
  assert.deepEqual(roundNumbers(' ８–９， 3、2-5,3；10 至 11',20),[2,3,4,5,8,9,10,11])
  assert.equal(compactRounds([2,3,4,5,8,9,10,11]),'2-5、8-11')
  for(const text of ['','0','-1','5-2','1-21','1.5','1e1','a','0050','1-3,','3+1','4/7'])assert.equal(roundNumbers(text,20),undefined,text)
})
test('batch relight skips taken, pinned, gaps and identical settings; only actual edits lose review',()=>{
  const plan=rows.map((r,i):PhotoRow=>({...r,queued:i<4,pinned:i===9,note:'keep',shot:{angle:'平视',...i===7?{light:'金色逆光'}:{}}}))
  plan[12]={...plan[12],missing:['pose']}
  const result=batchLight(plan,opts,'1-13','金色逆光')!
  assert.deepEqual(result.changed,[5,6,7,9,11,12])
  assert.deepEqual(result.protectedRows,[1,2,3,4,10,13])
  assert.deepEqual(result.same,[8])
  for(const [i,r] of result.rows.entries()){
    assert.equal(r.recipe,plan[i].recipe);assert.equal(r.note,'keep');assert.equal(r.shot?.angle,'平视')
    if(result.changed.includes(i+1))assert.equal(r.selected,false)
    else assert.equal(r,plan[i])
  }
  assert.equal(plan[5].shot?.light,undefined)
  const fixed=setArtChoice(opts.art,'light','fixed',['金色逆光'])
  assert.equal(batchLight(rows,{...opts,art:fixed},'1-20','金色逆光')!.rows,rows)
  assert.equal(batchLight(rows,{...opts,mode:'ordered'},'2','霓虹'),undefined)
  assert.equal(batchLight(rows,opts,'1','bad'),undefined)
})
test('20/8 restoration and frozen receipts survive an old saved card, refresh and shuffled catalog',()=>{
  const old=saved()
  const changed=batchLight(rows,opts,'5-12','金色逆光')!
  const point=makeCheckpoint(baseKey(base),{locks,planId,opts,rows:changed.rows},false,'seed')
  assert.deepEqual(differentShots(point,old),changed.changed)
  assert.deepEqual(differentShots(point,saved(changed.rows)),[])
  const restored=recoverCard(decodeCheckpoint(encodeCheckpoint(point)),base,{...catalog,pose:[...poses].reverse()},true,'seed')
  const plan=resolveSeries(restored,base,pools)
  const frozen=resumeRows(plan,{receipts:[{rounds:[1,2,3,4]}]} as Parameters<typeof resumeRows>[1])
  assert.equal(frozen.filter(r=>r.queued).length,4)
  assert.equal(frozen.filter(r=>r.selected).length,8)
  assert.deepEqual(frozen.map(r=>r.shot),changed.rows.map(r=>r.shot))
  assert.deepEqual(frozen.map(rowKeys),rows.map(rowKeys))
  assert.ok(!old.rows.some(r=>r.queued||r.shot))
  assert.throws(()=>recoverCard(point,{...base,costume:null},catalog,false,'seed'))
  assert.throws(()=>recoverCard({...point,restricted:true},base,catalog,true,'seed'))
  assert.equal(recoverCard(point,base,catalog,false,'changed').rows.filter(r=>r.selected).length,0)
})
test('a structural record never carries raw IDs, handwritten identifiers, selected text, job data or picture bytes',()=>{
  const secret='sk-'+('1234567890'.repeat(2))
  const filters=defaultFilters()
  filters.pose.keyword=secret
  filters.portrait.chosen=['portrait'+secret]
  const art=setArtChoice({...defaultArt(),script:'https://example.test/s',notes:secret},'light','custom',[secret])
  const raw=encodeCheckpoint(makeCheckpoint(baseKey(base),{locks,planId,opts:{...opts,filters,art},
    rows:rows.map(r=>({...r,note:secret,submitted:{manualHair:true,prompt:secret,preview:secret,info:secret,warnings:[]}}))},true,'seed'))
  assert.ok(!raw.includes(secret))
  assert.doesNotMatch(raw,/private-customer|example\.test|sk-123|test_\d|https:|data:image|NNNN/)
  const point=decodeCheckpoint(raw)
  assert.ok(point.omitted&&point.filtered)
  assert.equal(point.card.rows.some(r=>r.selected),false)
  assert.throws(()=>decodeCheckpoint(raw.replace('"note":""','"note":"abcd"')))
  assert.throws(()=>decodeCheckpoint('truncated'))
  assert.throws(()=>decodeCheckpoint('a'.repeat(129*1024)))
  const missing=rows[1].recipe.pose!.id
  const list={...catalog,pose:poses.filter(x=>x.id!==missing)}
  const plan=resolveSeries(recoverCard(point,base,list,false,'seed'),base,available(list,opts.lens),{allowGaps:true})
  assert.deepEqual(plan[1].missing,['pose'])
  assert.equal(plan[1].recipe.pose,null)
  assert.equal(plan[1].selected,false)
})
test('reuse on three new customers keeps eight exact camera/light/crop shots with no old identity or claims',()=>{
  const art=setArtChoice({...defaultArt(),notes:'old-text',script:'old-text'},'framing','fixed',['半身'])
  const old=saved(rows.slice(0,8).map((r,i)=>({...r,note:'old-text',queued:i<4,pinned:true,shot:{light:i%2?'窗光':'柔光箱'}})),{...opts,art,rounds:8})
  const first=JSON.stringify(old)
  const ids=new Set()
  for(const n of [1,2,3]){
    const fresh={...base,portrait:{...portrait,id:'a'+n},costume:{...costume,id:'b'+n}}
    const next=reuseShots(old,fresh,[...poses].reverse(),'new')
    ids.add(next.planId)
    assert.ok(validSeries(next))
    assert.notEqual(next.planId,old.planId)
    assert.doesNotMatch(JSON.stringify(next),/private-customer|old-text/)
    const restored=resolveSeries(next,fresh,pools)
    for(const [i,row] of restored.entries()){
      assert.equal(itemKey(row.recipe.pose),old.rows[i].keys[2])
      assert.ok(row.recipe.pose?.useDepth)
      assert.equal(row.recipe.costume,fresh.costume)
      assert.equal(row.recipe.portrait,fresh.portrait)
      assert.equal(row.shot?.light,old.rows[i].shot?.light)
      assert.equal(row.shot?.framing,'半身')
      assert.ok(!row.selected&&!row.pinned&&!row.queued&&!row.note)
    }
  }
  assert.equal(ids.size,3)
  assert.equal(JSON.stringify(old),first)
  const absent=rows.slice(0,2).map(row=>row.recipe.pose!.id)
  const partial=poses.map(p=>p.id===absent[0]?{...p,原图:'bad://invalid'}:p).filter(p=>p.id!==absent[1])
  const newCard=reuseShots(old,base,partial,'new')
  const gaps=resolveSeries(newCard,base,pools,{allowGaps:true})
  assert.deepEqual(gaps.map(r=>!!r.missing).slice(0,3),[true,true,false])
  assert.throws(()=>reuseShots(old,base,[],'new'))
})
