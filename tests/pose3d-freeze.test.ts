import test from 'node:test'
import assert from 'node:assert/strict'
import { frozenLabel, frozenMetadata, readFrozen } from '../src/lib/frozenPose'
import { customReference, poseImagePath } from '../src/lib/recipeImages'
import { comparisonReferences } from '../src/lib/comparisonReferences'
import type { GenerationHistoryItem } from '../src/types/gallery'

test('frozen 3D snapshot labels survive export; never transfer a scene ID, model URL or unknown field',()=>{
 const base=customReference('pose','侧身','data:image/png;base64,AQ==',1,1,1)
 for(const [key,label] of [['model','3D 灰模'],['skeleton','3D 骨架'],['depth','3D 深度图']] as const){
  const pose={...base,pose3dOutput:key,角度:'斜侧',pose3dSceneId:'local-only',useDepth:false}
  assert.deepEqual(frozenMetadata(pose),{kind:key,angle:'斜侧'})
  assert.deepEqual(readFrozen({kind:key,angle:'斜侧',source:'elsewhere',sceneId:'not portable'}),{kind:key,angle:'斜侧'})
  assert.equal(frozenLabel(pose),label);assert.equal(poseImagePath(pose,true),base.原图)
  const history={snapshot:{recipe:{pose}}} as GenerationHistoryItem
  assert.equal(comparisonReferences(history)[0].url,base.原图);assert.ok(comparisonReferences(history)[0].label.includes(label))
 }
 assert.equal(readFrozen({kind:'unknown'}),undefined)
 assert.deepEqual(readFrozen({kind:'depth',angle:'not an output camera'}),{kind:'depth'})
 assert.equal(frozenLabel(base),'')
})
