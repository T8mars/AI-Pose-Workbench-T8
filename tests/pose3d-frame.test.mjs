import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitPoseProjection, poseFrame } from '../public/assets/pose3d/frame.mjs'

const points=[-1,-.9,2,1,0.9,2.5,0,0,3]
const camera={slopeX:.154,slopeY:.275,near:.02,far:60}
test('presets use exact 1:1, 2:3, 9:16; retained default is the old 768×960',()=>{
  assert.deepEqual(poseFrame(),{id:'4:5',width:768,height:960})
  for(const id of ['1:1','2:3','9:16']){
    const [w,h]=id.split(':').map(Number), frame=poseFrame(id)
    assert.equal(frame.width*h,frame.height*w)
  }
  assert.throws(()=>poseFrame('not-a-ratio'),/画幅/)
})
test('narrow framing reports clipping in exact mode, and automatic fit clears it without independently changing channels',()=>{
  const original=fitPoseProjection(points,{...camera,fit:false})
  assert.equal(original.bounds.clipped,true)
  assert.equal(original.adjusted,false)
  const fit=fitPoseProjection(points,{...camera,fit:true})
  assert.equal(fit.original.clipped,true)
  assert.equal(fit.bounds.clipped,false)
  assert.ok(fit.shift[2]>0)
  assert.ok(fit.bounds.left>=-.85 && fit.bounds.right<=.85)
  assert.ok(fit.bounds.bottom>=-.85 && fit.bounds.top<=.85)
  assert.equal(fit.distance[1]-fit.distance[0],1)
})
test('an in-frame adopted camera is unchanged; invalid coordinates fail instead of writing a blank image',()=>{
  const f=fitPoseProjection([-.1,-.1,2,.1,.1,2.1],camera)
  assert.deepEqual(f.shift,[0,0,0])
  assert.equal(f.adjusted,false)
  const behind=fitPoseProjection([.03,0,-1,.06,0,1],camera)
  assert.equal(behind.original.planes,true)
  assert.equal(behind.bounds.planes,false)
  assert.throws(()=>fitPoseProjection([0,NaN,1],camera),/坐标/)
})
