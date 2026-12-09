import assert from 'node:assert/strict'
import {test} from 'node:test'
import { createBackgroundEdgeReview, type ReviewedBackgroundEdgeInput } from '../src/lib/reviewedBackgroundEdge'

function input(tone=0) {
  const width=96,height=96,n=width*height
  const base=new Uint8ClampedArray(n*4)
  const originalMask=new Uint8Array(n),approval=new Uint8Array(n),guard=new Uint8Array(n)
  const index=(x:number,y:number)=>y*width+x
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=index(x,y)
    base.set([100,120,140,255],4*i)
    originalMask[i]=x>=48?255:0
    approval[i]=y>=12&&y<68&&x>=45&&x<=50?1:0
    guard[i]=x===47&&y<42?1:0
  }
  const candidate=new Uint8ClampedArray(base)
  for(let y=12;y<68;y++)for(let x=45;x<=50;x++){
    const i=index(x,y)*4
    candidate[i]+=tone;candidate[i+1]+=tone
  }
  return {width,height,base,candidate,originalMask,approval,guard,index}
}

test('coherent supported edge, frozen border, strong protection, no source writes',()=>{
  const i=input(36), s=createBackgroundEdgeReview({requireEvidence:true})
  const pristine=new Uint8ClampedArray(i.base)
  const p=s.preview(i)
  assert.equal(p.evidence?.status,'supported')
  assert.ok((p.evidence?.supportTiles??0)>12)
  assert.ok(p.changedPixels>100)
  assert.ok(p.excluded.hardGuard>0)
  const out=s.resolve(p.id,'adopt')
  for(let k=0;k<i.approval.length;k++){
    if(!i.approval[k]||i.guard[k])assert.deepEqual(out.slice(k*4,k*4+4),pristine.slice(k*4,k*4+4))
    assert.equal(out[k*4+3],pristine[k*4+3])
  }
  assert.deepEqual(i.base,pristine)
})

test('wide quantization noise and concentrated large contrast both abstain exactly',()=>{
  const mild=input(3), tiny=input(0)
  for(let y=22;y<25;y++)for(let x=48;x<51;x++)tiny.candidate.set([160,180,200,255],4*tiny.index(x,y))
  for(const fixture of [mild,tiny]){
    const s=createBackgroundEdgeReview({requireEvidence:true})
    const p=s.preview(fixture)
    assert.equal(p.evidence?.status,'insufficient')
    assert.ok((p.evidence?.proposedPixels??0)>0)
    assert.deepEqual(p.pixels,fixture.base)
    assert.equal(p.changedPixels,0)
    assert.throws(()=>s.resolve(p.id,'adopt'),/evidence-required/)
    assert.equal(s.hasPendingPreview(),false)
  }
})

test('different same-size reference abstains even if the edge has strong support',()=>{
  const i=input(36), s=createBackgroundEdgeReview({requireEvidence:true})
  for(let y=0;y<72;y++)for(let x=0;x<24;x++)i.candidate.set([180,210,230,255],4*i.index(x,y))
  const p=s.preview(i)
  assert.ok((p.evidence?.supportTiles??0)>12)
  assert.equal(p.evidence?.status,'different-reference')
  assert.equal(p.evidence?.divergentQuadrants,2)
  assert.deepEqual(s.resolve(p.id,'keep'),i.base)
})

test('matching unchanged reference yields original only, and stale token cannot commit',()=>{
  const i:ReviewedBackgroundEdgeInput=input(0), s=createBackgroundEdgeReview({requireEvidence:true})
  const p=s.preview(i), q=s.preview(i)
  assert.equal(q.evidence?.status,'no-change')
  assert.throws(()=>s.resolve(p.id,'keep'),/preview-expired/)
  assert.deepEqual(s.resolve(q.id,'keep'),i.base)
})

