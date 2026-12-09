import assert from 'node:assert/strict'
import {test} from 'node:test'
import {auditMaskedContact,contactPointEligible,mayExportContact} from '../src/lib/maskedContactReview'

const sample=()=>{
 const w=64,h=64, n=w*h
 const before=new Uint8ClampedArray(n*4),after=new Uint8ClampedArray(n*4),mask=new Uint8ClampedArray(n*4)
 for(let i=0;i<n;i++){
  const x=i%w,y=Math.floor(i/w)
  before.set([80,120,100,255],i*4)
  after.set([x>=12&&x<=49&&y>=15&&y<=39 ? 160:80,120,100,255],i*4)
  const c=x>=12&&x<=49&&y>=15&&y<=39 ? 255:0
  mask.set([c,c,c,255],i*4)
 }
 return {w,h,before,after,mask}
}
test('contact review bins exact off-mask pixels and crops without dropping any edge',()=>{
 const {w,h,before,after,mask}=sample(),got=auditMaskedContact(w,h,before,after,mask)
 assert.equal(got.edited,950)
 assert.equal(got.insideChanged,950)
 assert.equal(got.outsideChanged,0)
 assert.equal(got.outside,w*h-950)
 assert.deepEqual(got.crop,{left:0,top:3,width:62,height:49})
 const unmodified=auditMaskedContact(w,h,before,before,mask)
 assert.equal(unmodified.insideChanged,0)
 assert.equal(mayExportContact(unmodified,1,[{x:14,y:21}],true,true,true),false)
})
test('human export requires all marks, before comparison and two affirmations',()=>{
 const {w,h,before,after,mask}=sample(),got=auditMaskedContact(w,h,before,after,mask)
 const marks=[{x:14,y:19},{x:24,y:20},{x:34,y:22},{x:45,y:32}]
 assert.equal(mayExportContact(got,4,marks,true,true,true),true)
 for(const opts of [[false,true,true],[true,false,true],[true,true,false]] as const){
   assert.equal(mayExportContact(got,4,marks,...opts),false)
 }
 assert.equal(mayExportContact(got,4,marks.slice(0,3),true,true,true),false)
 assert.equal(mayExportContact(got,4,[...marks.slice(0,3),marks[0]],true,true,true),false)
 assert.equal(contactPointEligible(got,marks,{x:13,y:20}),false)
 assert.equal(contactPointEligible(got,marks,{x:7,y:20}),false)
})
test('reject deceptive unmasked alpha changes, malformed or empty mattes',()=>{
 const {w,h,before,after,mask}=sample()
 after[3]=254
 const audit=auditMaskedContact(w,h,before,after,mask)
 assert.equal(audit.outsideChanged,1)
 assert.equal(mayExportContact(audit,1,[{x:14,y:21}],true,true,true),false)
 mask[0]=1
 assert.throws(()=>auditMaskedContact(w,h,before,after,mask),/invalid-contact-matte/)
 for(let i=0;i<mask.length;i+=4)mask.fill(0,i,i+3)
 assert.throws(()=>auditMaskedContact(w,h,before,after,mask),/missing-contact-scope/)
})

