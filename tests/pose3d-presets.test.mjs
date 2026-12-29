import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as T from '../public/assets/pose3d/three.module.mjs'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {armKeys,createArmTransfer} from '../public/assets/pose3d/arm-transfer.mjs'
import {defaultProp} from '../public/assets/pose3d/props.mjs'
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

test('single-arm preview is read-only, moves only the 19 selected joints, retains three locks and survives the next drag',async()=>{
 const {ctrl,host,bones}=await create(),apply=createArmTransfer(host,bones,ctrl)
 ctrl.preset('boxing-guard')
 for(const key of ['hand_r','foot_l','foot_r'])ctrl.lock(key,key.startsWith('hand')?'wrist':'sole')
 const before=ctrl.state(),locations=Object.fromEntries(Object.keys(bones).map(k=>[k,wp(bones[k])]))
 const plan=apply.setup('l','boxing-jab')
 assert.deepEqual(ctrl.state(),before)
 assert.deepEqual(plan.warnings,[])
 assert.ok(Math.abs(plan.shift-.339)<.001)
 assert.equal(plan.kept,3)
 const group=armKeys(bones,'l')
 assert.equal(group.length,19)
 assert.equal(group.filter(x=>/_0[123]_l$/.test(x)).length,15)
 assert.equal(Object.keys(bones).length-group.length,34)
 apply.apply('l','boxing-jab')
 const after=ctrl.state()
 assert.deepEqual(after.locks,before.locks)
 assert.equal(after.poles.hand_l,undefined)
 for(const [name,bone] of Object.entries(bones)){
  if(group.includes(name))assert.deepEqual(after.q[name],plan.full.q[name])
  else{
   assert.deepEqual(after.q[name],before.q[name])
   assert.equal(wp(bone).distanceTo(locations[name]),0,name)
  }
 }
 ctrl.move('hand_l',new T.Vector3(.005,.003,.001))
 assert.equal(ctrl.limbAudit().filter(c=>c.status==='ok').length,3)
 assert.ok(Object.values(ctrl.state().q).flat().every(Number.isFinite))
 ctrl.restore(before)
 assert.deepEqual(ctrl.state(),before)
 assert.throws(()=>ctrl.trial(()=>{ctrl.preset('seat');throw Error('renderer unavailable')}),/renderer/)
 assert.deepEqual(ctrl.state(),before)
})
test('unsafe or indistinguishable transfers fail closed and never change the current skeleton',async()=>{
 const {ctrl,host,bones}=await create(),arm=createArmTransfer(host,bones,ctrl)
 for(const [source,donor,side,message] of [
  ['stretch-seated','rest','l',/地面/],['crawl','rest','l',/支撑/],
  ['rest','hip','r',/穿插/],['rest','seat','l',/相同/],
  ['rest','not-a-preset','r',/预设/],['rest','boxing-jab','x',/左臂/],
 ]){
  ctrl.preset(source)
  const before=ctrl.state()
  assert.throws(()=>arm.apply(side,donor),message)
  assert.deepEqual(ctrl.state(),before)
 }
 ctrl.preset('boxing-guard')
 const before=ctrl.state()
 const rail=defaultProp('rail')
 assert.throws(()=>arm.apply('l','boxing-jab',{support:{...rail,contacts:['hand_l']}}),/支撑/)
 const hand=ctrl.trial(()=>{arm.apply('l','boxing-jab');return wp(bones.hand_l)})
 assert.throws(()=>arm.apply('l','boxing-jab',{support:{...rail,x:hand.x,z:hand.z,railHeight:hand.y+.028}}),/道具/)
 assert.deepEqual(ctrl.state(),before)
 ctrl.lock('hand_l','wrist')
 const locked=ctrl.state()
 assert.throws(()=>arm.apply('l','boxing-jab'),/固定/)
 assert.deepEqual(ctrl.state(),locked)
})
