import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import * as T from '../public/assets/pose3d/three.module.mjs'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {skinComponent} from '../public/assets/pose3d/skin-attributes.mjs'
import {createPoseControls} from '../public/assets/pose3d/kinematics.mjs'
import {mapHumanoid} from '../public/assets/pose3d/mapping.mjs'
globalThis.ProgressEvent??=class{constructor(type,o){Object.assign(this,{type},o)}}
test('interleaved JOINTS and normalized integer WEIGHTS support mapping, foot locators and wrist controls',async()=>{
 const model=await new GLTFLoader().parseAsync(fs.readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8'),'')
 let mesh; model.scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o})
 for(const n of ['skinIndex','skinWeight']){
  const src=mesh.geometry.getAttribute(n),norm=n==='skinWeight',arr=new Uint16Array(src.count*6)
  for(let i=0;i<src.count;i++)for(let j=0;j<4;j++)arr[i*6+1+j]=Math.round(skinComponent(src,i,j)*(norm?65535:1))
  const dest=new T.InterleavedBufferAttribute(new T.InterleavedBuffer(arr,6),4,1,norm)
  mesh.geometry.setAttribute(n,dest)
  assert.equal(typeof dest.getComponent,'undefined')
  for(const i of [0,23,831])for(let j=0;j<4;j++)assert.ok(Math.abs(skinComponent(dest,i,j)-skinComponent(src,i,j))<.00002)
 }
 model.scene.updateMatrixWorld(true)
 const rig=mapHumanoid(model,null);assert.equal(rig.supported,true);assert.equal(Object.keys(rig.bones).length,53)
 const c=createPoseControls(model.scene,rig.bones,rig),before=c.state()
 c.lock('foot_l','sole');c.move('hand_r',new T.Vector3(.1,0,.1));assert.ok(c.state().locks.foot_l);assert.notDeepEqual(c.state().q.upperarm_r,before.q.upperarm_r)
})
