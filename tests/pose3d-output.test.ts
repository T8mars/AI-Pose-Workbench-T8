import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unzipSync } from 'fflate'
import { packagePoseOutputs,poseBundleFilename,poseOutputOptions,posePngDimensions } from '../src/lib/pose3dOutput'
import type { PoseCaptureBundle } from '../src/lib/pose3dOutput'

const raster='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const box={left:-.25,right:.25,bottom:-.25,top:.25,clipped:false,planes:false}
const sample:PoseCaptureBundle={images:{model:raster,depth:raster,skeleton:raster},frame:{id:'1:1',width:1,height:1},
  angle:'当前机位', fit:true,adjusted:false,clipped:false,bounds:box,originalBounds:box,
  camera:{type:'perspective',position:[0,0,2],target:[0,0,0],zoom:1,fov:32,aspect:1,near:.02,far:60,projection:[],worldInverse:[]},
  depth:{min:1,max:2,encoding:'relative-camera-distance-near-bright',background:0,minForeground:18,maxForeground:255},
}
test('pose package stores actual PNG dimensions, per-file integrity and no editable scene or model',async()=>{
  assert.deepEqual(posePngDimensions(raster),{width:1,height:1})
  const files=unzipSync(await packagePoseOutputs(sample))
  assert.deepEqual(Object.keys(files),['gray-model.png','relative-depth.png','skeleton.png','manifest.json'])
  const description=JSON.parse(new TextDecoder().decode(files['manifest.json']))
  assert.equal(description.camera.aspect,1)
  assert.equal(description.files.skeleton.bytes,files['skeleton.png'].length)
  assert.match(description.files.depth.sha256,/^[a-f0-9]{64}$/)
  assert.ok(!('sceneId' in description))
  await assert.rejects(packagePoseOutputs({...sample,frame:{id:'1:1',width:2,height:2}}),/像素尺寸/)
  await assert.rejects(packagePoseOutputs({...sample,images:{model:raster}}),/缺少/)
})
test('frame options migrate safely and generated portable filenames do not use user directories',()=>{
  assert.deepEqual(poseOutputOptions({frame:'9:16',fit:false}),{frame:'9:16',fit:false})
  assert.deepEqual(poseOutputOptions({frame:'bad',fit:'false'}),{frame:'4:5',fit:true})
  assert.doesNotMatch(poseBundleFilename('../:手部|参考','9:16'),/[/\\:|]/)
})
