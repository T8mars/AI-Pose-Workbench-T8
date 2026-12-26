import assert from 'node:assert/strict'
import test from 'node:test'
import { surveyFocus, surveyMatte, sameSurveySource } from '../src/lib/surveyRetouch'
import { compositeInpaintRgba } from '../src/lib/localInpaintRaster'
import type { GenerationHistoryItem } from '../src/types/gallery'

test('10 repair probes: even a full repaint cannot modify the outside or any guard pixel',()=>{
  const w=103,h=81
  const before=Uint8ClampedArray.from({length:4*w*h},(_,i)=>i%4===3?255:(i*23)%121)
  const after=before.map(()=>255)
  for(const r of [0,1,6,16,64]) for(const x of [0,0.26]) {
    const box={x,y:0.15,width:0.7,height:0.66}
    const guard=Uint8Array.from({length:w*h},(_,i)=>i%w===40 ? 1 : i%w===41 ? 255 : 0)
    const blank = new Uint8Array(w*h)
    assert.ok(!surveyMatte(blank,w,h,r,box,guard).some(Boolean))
    const matte=surveyMatte(blank.fill(255),w,h,r,box,guard)
    const composite=compositeInpaintRgba(before,after,matte)
    let changed=0
    for (let i=0;i<w*h;i++) {
      const col=i%w,row=Math.floor(i/w)
      const protectedPixel=guard[i] || col/w<box.x || (col+1)/w>box.x+box.width || row/h<box.y || (row+1)/h>box.y+box.height
      if (protectedPixel) {
        assert.equal(matte[i],0)
        for(let c=0;c<4;c++) assert.equal(composite[4*i+c],before[4*i+c])
      } else if (composite[i*4]!==before[i*4]) changed++
    }
    assert.ok(changed>0)
  }
})

test('an old box cannot turn into an unrestricted edit or attach to changed source pixels',()=>{
  const x=0.1,y=0.1
  assert.throws(()=>surveyMatte(new Uint8Array(64*64),64,64,2,{x,y,width:1,height:1}))
  const outside=new Uint8Array(64*64)
  outside.fill(255,0,64*6)
  assert.ok(!surveyMatte(outside,64,64,16,{x,y,width:.5,height:.5}).some(Boolean))
  assert.deepEqual(surveyFocus({x:0,y:0,width:.1,height:.1}),{x:.0625,y:.0625,scale:8})
  const surveyItem={id:'one',createdAt:20,imageUrl:'a'} as GenerationHistoryItem
  assert.ok(sameSurveySource({surveyItem},surveyItem))
  assert.equal(sameSurveySource({surveyItem},{...surveyItem,imageUrl:'b'}),false)
  assert.equal(sameSurveySource({surveyItem},{...surveyItem,createdAt:21}),false)
})
