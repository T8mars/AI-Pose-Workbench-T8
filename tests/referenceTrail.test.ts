import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyTrail, rememberReferences, travelReferences } from '../src/lib/referenceTrail'
import { noLocks } from '../src/lib/photoPlan'
import type { RecipeState } from '../src/types/gallery'

function draft(n:number):RecipeState {
  return {portrait:{id:'p'+n,原图:'p'+n},costume:{id:'c'+n,原图:'c'+n},pose:{id:'v'+n,体系:'s',原图:'v'+n,useDepth:n===1},
    characterAngles:{portraitId:'p'+n,views:[{kind:'right',png:'png'+n,enabled:true}]}} as unknown as RecipeState
}
test('one group, one step: undo and redo keep later manual count, prompt attachments and angles intact',()=>{
  const a=draft(0),b=draft(1),c=draft(2)
  const first=rememberReferences(emptyTrail(),a,b,false,true,{before:8,after:1,token:'initial'})
  const all=rememberReferences(first,b,c,true,false)
  assert.equal(rememberReferences(all,c,c,false,false),all)
  const extraImages=[{id:'late',name:'mine',url:'local'}]
  const last=travelReferences(all,false,{...c,extraImages},false,noLocks,'initial')!
  assert.equal(last.depth,true)
  assert.deepEqual(last.recipe,{...b,extraImages})
  assert.equal(travelReferences(last.trail,false,last.recipe,true,noLocks,'initial')?.count,8)
  const undo=travelReferences(last.trail,false,last.recipe,true,noLocks,'manual4')!
  assert.equal(undo.count,undefined)
  assert.deepEqual(undo.recipe,{...a,extraImages})
  const redo=travelReferences(undo.trail,true,undo.recipe,false,noLocks,'manual4')!
  assert.equal(redo.count,undefined)
  assert.deepEqual(redo.recipe,last.recipe)
  assert.deepEqual(rememberReferences(redo.trail,last.recipe,a,true,false).future,[])
})
test('reject changed files, changed depth, and explicit locks; unchanged lock is not part of a pose-only step',()=>{
  const a=draft(0),b={...a,pose:draft(1).pose}
  const t=rememberReferences(emptyTrail(),a,b,false,true)
  assert.throws(()=>travelReferences(t,false,b,false,noLocks))
  assert.throws(()=>travelReferences(t,false,{...b,pose:{...b.pose!,原图:'replaced'}},true,noLocks))
  assert.throws(()=>travelReferences(t,false,b,true,{...noLocks,pose:true}))
  assert.deepEqual(travelReferences(t,false,b,true,{...noLocks,portrait:true})?.recipe,a)
  assert.deepEqual(Object.keys(t.past[0].before),['pose'])
})
test('trail is capped and never stores providers or prompts',()=>{
  let trail=emptyTrail()
  for(let i=0;i<60;i++)trail=rememberReferences(trail,draft(i),draft(i+1),false,false)
  assert.equal(trail.past.length,24)
  assert.doesNotMatch(JSON.stringify(trail),/provider|prompt/i)
})
