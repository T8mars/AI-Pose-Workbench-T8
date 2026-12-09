import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contactCoverageAt, contactPointEligible, mayExportContact, restoreContactSubmask, assertContactSubmask, type MaskedContactAudit } from '../src/lib/maskedContactReview'

function fixture() {
  const width=64,height=64,matte=new Uint8Array(width*height)
  for(let y=12;y<46;y++)for(let x=12;x<46;x++)matte[y*width+x]=x<=14?178:255
  const audit:MaskedContactAudit={width,height,matte,crop:{left:0,top:0,width,height},edited:1156,outside:2940,insideChanged:22,outsideChanged:0}
  return audit
}
test('visible unchanged fingertip outside the mask belongs to retained role, never to selected repair',()=>{
  const a=fixture()
  const inside={x:13,y:19},outside={x:7,y:29,scope:'retained'} as const
  assert.equal(contactCoverageAt(a,inside),'feather')
  assert.equal(contactCoverageAt(a,outside),'retained')
  assert.equal(contactPointEligible(a,[],{x:7,y:29}),false)
  assert.equal(contactPointEligible(a,[],outside),true)
  assert.equal(contactPointEligible(a,[],{...inside,scope:'retained'}),false)
  assert.equal(mayExportContact(a,2,[inside,outside],true,true,true),true)
  assert.equal(mayExportContact(a,2,[inside,outside],false,true,true),false)
  assert.equal(mayExportContact(a,2,[inside,outside],true,true,false),false)
  assert.equal(mayExportContact({...a,outsideChanged:1},2,[inside,outside],true,true,true),false)
})
test('the no-separable-tips mode requires its own confirmation plus actual comparison and contact checks',()=>{
  const a=fixture()
  assert.equal(mayExportContact(a,-1,[],true,true,true,true),false)
  assert.equal(mayExportContact(a,0,[],true,true,true),false)
  assert.equal(mayExportContact(a,0,[],true,true,false,true),false)
  assert.equal(mayExportContact(a,0,[],true,true,true,true),true)
  assert.equal(mayExportContact(a,4,[],true,true,true,true),false)
})
test('submask restoration is local, cannot reopen original protection or locks, never changes input bytes',()=>{
  const a=fixture(),w=new Uint8Array(a.matte.length),guard=new Uint8Array(w.length)
  w[30*64+30]=192;guard[28*64+27]=255
  const buffered=new Uint8Array(w)
  assert.equal(restoreContactSubmask(a,w,guard,{x:7,y:30},14).blocked,true)
  assert.equal(restoreContactSubmask(a,w,guard,{x:27,y:28},14).blocked,true)
  const x=restoreContactSubmask(a,w,guard,{x:27,y:30},14)
  assert.ok(x.changed>100)
  assert.equal(x.matte[28*64+27],0)
  assert.equal(x.matte[30*64+27],255)
  assert.deepEqual(w,buffered)
  assert.doesNotThrow(()=>assertContactSubmask(a,x.matte))
  for(let i=0;i<w.length;i++){
    const yy=Math.floor(i/64),xx=i%64
    if(!a.matte[i]||guard[i]||Math.hypot(xx-27,yy-30)>=14) assert.equal(x.matte[i],w[i])
    assert.ok(x.matte[i]>=w[i])
  }
  const larger=new Uint8Array(w)
  larger[0]=1
  assert.throws(()=>restoreContactSubmask(a,larger,guard,{x:27,y:30},14),/exceeds-original/)
  assert.throws(()=>restoreContactSubmask(a,w,guard,{x:27,y:30},99),/invalid-contact-radius/)
})

