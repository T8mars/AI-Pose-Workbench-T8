import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as T from '../public/assets/pose3d/three.module.mjs'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {mapHumanoid} from '../public/assets/pose3d/mapping.mjs'
import {createPoseControls} from '../public/assets/pose3d/kinematics.mjs'
import {POSE_PRESETS,POSE_PRESET_BY_ID} from '../public/assets/pose3d/pose-presets.mjs'
globalThis.ProgressEvent??=class extends Event{constructor(type,init){super(type);Object.assign(this,init)}}
const v=()=>new T.Vector3()
const wp=b=>b.getWorldPosition(v())
const real=POSE_PRESETS.filter(x=>x.pose)
const digest=o=>JSON.stringify(o)
async function create(){
 const data=fs.readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8')
 const model=await new GLTFLoader().parseAsync(data,'')
 const root=model.scene;root.updateMatrixWorld(true)
 const box=new T.Box3().setFromObject(root,true),scale=1.76/Math.max(...box.getSize(v()).toArray())
 const center=box.getCenter(v());root.scale.multiplyScalar(scale);root.position.add(new T.Vector3(-center.x,-box.min.y,-center.z).multiplyScalar(scale))
 const host=new T.Group();host.add(root);host.updateMatrixWorld(true)
 const {bones,supported,capabilities}=mapHumanoid(model,null)
 assert.ok(supported&&capabilities.calibrated)
 return {ctrl:createPoseControls(host,bones,{supported,capabilities}),host,bones}
}
function minSkin(host){
 let min=Infinity;host.updateMatrixWorld(true);const vec=v()
 host.traverse(m=>{if(!m.isSkinnedMesh)return;m.skeleton.update();for(let i=0;i<m.geometry.attributes.position.count;i++)min=Math.min(min,m.getVertexPosition(i,vec).applyMatrix4(m.matrixWorld).y)})
 return min
}
test('all offline presets are unique, repeatable, editable and restore without resizing the embedded armature',async()=>{
 const {ctrl,host,bones}=await create();const lengths=Object.fromEntries(Object.entries(bones).filter(([n])=>!['Root','pelvis'].includes(n)).map(([n,b])=>[n,b.position.length()]))
 const seen=new Set()
 assert.ok(real.length>=12);assert.equal(POSE_PRESET_BY_ID.size,POSE_PRESETS.length)
 for(const {id,pose} of real){
  ctrl.preset(id);const s=ctrl.state();assert.ok(!seen.has(digest(s.q)),id);seen.add(digest(s.q))
  assert.ok(Math.abs(minSkin(host)-(pose.airborne??0))<1e-5,id+' floor clearance')
  ctrl.preset(id);assert.equal(digest(ctrl.state()),digest(s),id)
  ctrl.rotate('head','y',3);assert.notEqual(digest(ctrl.state().q.head),digest(s.q.head),id)
  ctrl.restore(s);for(const [n,q] of Object.entries(s.q))assert.ok(ctrl.state().q[n].every((x,i)=>Math.abs(x-q[i])<1e-9),id+' '+n)
  for(const [n,d] of Object.entries(lengths))assert.equal(bones[n].position.length(),d,id+' '+n)
 }
 const s=ctrl.state();assert.throws(()=>ctrl.preset('bad-preset'));assert.equal(digest(ctrl.state()),digest(s))
})
test('the named movement is present on the real armature, including V fingers and close-range support',async()=>{
 const {ctrl,bones}=await create()
 ctrl.preset('arabesque')
 assert.ok(wp(bones.foot_l).z<wp(bones.pelvis).z-.6)
 assert.ok(wp(bones.foot_l).y>wp(bones.foot_r).y+.7)
 ctrl.preset('front-kick')
 assert.ok(wp(bones.foot_l).z>wp(bones.pelvis).z+.6)
 assert.ok(wp(bones.foot_l).y>wp(bones.foot_r).y+1)
 assert.ok(Math.abs(wp(bones.foot_r).x-wp(bones.pelvis).x)<.08)
 ctrl.preset('boxing-guard')
 const guarded=wp(bones.hand_l).distanceTo(wp(bones.head))
 ctrl.preset('boxing-jab')
 assert.ok(wp(bones.hand_l).distanceTo(wp(bones.head))>guarded+.25)
 function checkV(){
  const gap=wp(bones.index_03_l).distanceTo(wp(bones.middle_03_l))
  const dir=f=>wp(bones[f+'_02_l']).sub(wp(bones[f+'_01_l'])).normalize()
  const angle=T.MathUtils.radToDeg(dir('index').angleTo(dir('middle')))
  assert.ok(gap>.055&&angle>30&&angle<70,'V spread: '+gap+' m, '+angle+'°')
 }
 ctrl.preset('自然站立');ctrl.hand('hand_l','双指V');checkV()
 ctrl.preset('peace');checkV()
})
