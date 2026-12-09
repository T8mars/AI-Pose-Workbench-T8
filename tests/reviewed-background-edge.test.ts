import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createBackgroundEdgeReview} from '../src/lib/reviewedBackgroundEdge'

const w=64,h=64, index=(x:number,y:number)=>x+w*y
function sample(){
 const base=new Uint8ClampedArray(w*h*4).fill(125)
 const candidate=new Uint8ClampedArray(w*h*4).fill(230)
 for(let i=0;i<w*h;i++){base[i*4+3]=252;candidate[i*4+3]=255}
 const originalMask=Uint8Array.from({length:w*h},(_,i)=>i%w>=32?255:0)
 const approval=new Uint8Array(w*h),guard=new Uint8Array(w*h)
 return {width:w,height:h,base,candidate,originalMask,approval,guard}
}
test('review can touch only chosen pixels within 8 native px of recorded boundary; guard and alpha dominate',()=>{
 const x=sample(),s=createBackgroundEdgeReview()
 const validOuter=index(24,11),validInner=index(33,38),notClose=index(23,12)
 const guard=index(25,12),weak=index(25,13),untouched=index(25,14)
 for(const i of [validOuter,validInner,notClose,guard,weak])x.approval[i]=255
 x.guard[guard]=1; x.candidate[weak*4+3]=247
 const r=s.preview(x)
 assert.equal(r.changedPixels,2)
 assert.equal(r.changesOnPreviouslyProtectedSide,1)
 assert.deepEqual(r.excluded,{hardGuard:1,awayFromBoundary:1,uncertainAlpha:1})
 assert.deepEqual(r.bounds,{left:24,top:11,right:33,bottom:38})
 assert.deepEqual([...r.pixels.slice(validOuter*4,validOuter*4+4)],[230,230,230,252])
 const before=new Uint8ClampedArray(x.base), adopted=s.resolve(r.id,'adopt')
 for(let i=0;i<before.length;i++){
  assert.equal(adopted[i],(i%4<3 && [validOuter,validInner].includes(Math.floor(i/4)))?230:before[i])
 }
 assert.equal(adopted[untouched*4],125)
 assert.throws(()=>s.resolve(r.id,'adopt'),/expired/)
 assert.deepEqual(x.base,before)
})
test('leave unchanged returns exact bytes even for a nonempty proposal; review arrays cannot alter the confirmed result',()=>{
 const x=sample(),s=createBackgroundEdgeReview()
 const i=index(29,28)
 x.approval[i]=1
 const p=s.preview(x)
 assert.equal(p.changedPixels,1)
 const pristine=new Uint8ClampedArray(x.base)
 p.pixels.fill(4);x.base.fill(5);x.candidate.fill(7)
 assert.deepEqual(s.resolve(p.id,'keep'),pristine)
 x.base.set(pristine);x.candidate[i*4]=241;x.candidate[i*4+3]=255
 const accepted=s.preview(x);accepted.pixels[i*4]=22
 assert.equal(s.resolve(accepted.id,'adopt')[i*4],241)
})
test('replacement, cancel, missing guards and oversized selection invalidate any earlier preview',()=>{
 const x=sample(),s=createBackgroundEdgeReview()
 x.approval[index(30,32)]=1
 const p=s.preview(x),q=s.preview(x)
 assert.throws(()=>s.resolve(p.id,'adopt'),/expired/)
 s.discard()
 assert.throws(()=>s.resolve(q.id,'adopt'),/expired/)
 const x0=s.preview(x)
 assert.throws(()=>s.preview({...x,guard:new Uint8Array(0)}),/invalid/)
 assert.throws(()=>s.resolve(x0.id,'adopt'),/expired/)
 const p0=s.preview(x)
 x.approval.fill(255)
 assert.throws(()=>s.preview(x),/too-large/)
 assert.throws(()=>s.resolve(p0.id,'adopt'),/expired/)
})
