import test from 'node:test'
import assert from 'node:assert/strict'
import { composePlan,lineKey,planLimit,rerollCell,type PhotoPools,type PhotoRow } from '../src/lib/photoPlan'
import { buildSeries,type PhotoSettings } from '../src/lib/photoSeries'
import type { RecipeState,PortraitItem,CostumeItem,PoseItem } from '../src/types/gallery'

const items=<T>(n:number,prefix:string)=>Array.from({length:n},(_,i)=>({id:prefix+i} as T))
const pools=(m:number,n:number):PhotoPools=>({portrait:items<PortraitItem>(1,'f'),costume:items<CostumeItem>(m,'c'),pose:items<PoseItem>(n,'p')})
const sample=pools(1,1)
const base:RecipeState={portrait:sample.portrait[0],costume:sample.costume[0],pose:sample.pose[0],extraImages:[]}
const locks={portrait:true,costume:false,pose:false}
const row=(p:PhotoPools,c:number,a:number):PhotoRow=>({recipe:{...base,costume:p.costume[c],pose:p.pose[a]},pinned:false,queued:false,note:'',selected:true})
test('QA · distinct + exclude-current: all 100 seeds find both 2 by 2 cross-pairs',()=>{
  const p=pools(2,2)
  for(let seed=0;seed<100;seed++){
    const rows=composePlan(base,p,2,seed,'distinct',false,true)
    assert.ok(rows.every(r=>lineKey(r)!==lineKey(base)))
    for(const key of ['costume','pose'] as const)assert.equal(new Set(rows.map(r=>r[key]?.id)).size,2)
  }
})
test('QA · displayed capacity can be scheduled for the 4 strategies and all three first-shot modes',()=>{
  for(let m=1;m<=5;m++)for(let n=1;n<=6;n++)for(const start of ['current','new','pool'] as const)
    for(const mode of ['distinct','ordered','spread','shuffle'] as const)for(const extra of [false,true]){
      const p=pools(m,n), first=extra?{...base,pose:{...base.pose!,id:'outside'}}:base
      const cap=planLimit(first,p,mode,start,locks)
      const opts={rounds:cap,seed:233,start,mode,repeat:false} as PhotoSettings
      if(cap>0){
        const result=buildSeries(first,p,opts,locks)
        assert.equal(new Set(result.map(r=>lineKey(r.recipe))).size,cap)
        if(start==='new')assert.ok(result.every(r=>lineKey(r.recipe)!==lineKey(first)))
        if(start==='current')assert.ok(result[0].pinned&&lineKey(result[0].recipe)===lineKey(first))
        if(mode==='distinct')for(const key of ['pose','costume'] as const)assert.equal(new Set(result.map(r=>r.recipe[key]?.id)).size,cap)
      }
      assert.throws(()=>buildSeries(first,p,{...opts,rounds:cap+1},locks))
    }
})
test('QA · excluded combinations stay excluded on redraw or pair exchange',()=>{
 const p=pools(2,2),r=[row(p,1,0),row(p,0,1)]
 assert.throws(()=>rerollCell(r,0,'costume',p.costume,0,false,base))
 assert.throws(()=>rerollCell(r,1,'costume',p.costume,0,true,base))
 const swapped=rerollCell(r,0,'costume',p.costume,0,true)
 assert.equal(swapped.exchange,1)
 assert.equal(swapped.rows[0].recipe.pose,r[0].recipe.pose)
 assert.equal(swapped.rows[1].recipe.costume,r[0].recipe.costume)
 r[1].queued=true
 assert.throws(()=>rerollCell(r,0,'costume',p.costume,0,true))
})
test('QA · limits at 0, 1, 100, 101 and a single motion candidate including current',()=>{
 const p=pools(10,10)
 assert.equal(composePlan(base,p,100,1,'spread',false).length,100)
 for(const count of [0,-1,101,2.1,NaN])assert.throws(()=>composePlan(base,p,count,1,'spread',false))
 assert.equal(planLimit(base,pools(1,4),'distinct','current',locks),1)
 assert.equal(planLimit(base,pools(1,4),'distinct','new',{...locks,costume:true}),3)
})
