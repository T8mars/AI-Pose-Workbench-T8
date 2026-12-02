import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as T from '../public/assets/pose3d/three.module.mjs'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {createPoseControls,solveTwoLink,validateCamera} from '../public/assets/pose3d/kinematics.mjs'
globalThis.ProgressEvent??=class {constructor(type,props){Object.assign(this,{type},props)}}
const data=fs.readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8')
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),wp=b=>b.getWorldPosition(V()),wq=b=>b.getWorldQuaternion(new T.Quaternion())
const digits=['thumb','index','middle','ring','pinky'], sides=['l','r']
const expected={Root:null,pelvis:'Root',spine_01:'pelvis',spine_02:'spine_01',spine_03:'spine_02',neck_01:'spine_03',head:'neck_01'}
for(const s of sides){
 const n=b=>b+'_'+s
 for(const [k,p] of [['clavicle','spine_03'],['upperarm',n('clavicle')],['lowerarm',n('upperarm')],['hand',n('lowerarm')],['thigh','pelvis'],['calf',n('thigh')],['foot',n('calf')],['ball',n('foot')]])expected[n(k)]=p
 for(const d of digits)for(let j=1;j<=3;j++)expected[n(d+'_0'+j)]=n(j===1?'hand':d+'_0'+(j-1))
}
const evidence={}
test.after(()=>{if(process.env.POSE3D_BIND_REPORT)fs.writeFileSync(process.env.POSE3D_BIND_REPORT,JSON.stringify(evidence,null,2)+'\n')})
async function mannequin(){
 const {scene}=await new GLTFLoader().parseAsync(data,'');scene.updateMatrixWorld(true)
 const box=new T.Box3().setFromObject(scene,true),size=box.getSize(V()),ctr=box.getCenter(V()),scale=1.76/Math.max(...size.toArray())
 scene.scale.multiplyScalar(scale);scene.position.add(V(-ctr.x,-box.min.y,-ctr.z).multiplyScalar(scale))
 const host=new T.Group();host.add(scene);host.updateMatrixWorld(true)
 let mesh;scene.traverse(x=>{if(x.isSkinnedMesh)mesh=x})
 const bones=Object.fromEntries(mesh.skeleton.bones.map(b=>[b.name,b])),messages=[]
 const c=createPoseControls(host,bones,{say:s=>messages.push(s)})
 return {host,bones,mesh,c,messages,vert:i=>mesh.getVertexPosition(i,V()).applyMatrix4(mesh.matrixWorld)}
}
const changed=(a,b)=>Object.keys(a.q).filter(k=>!a.q[k].every((v,i)=>Math.abs(v-b.q[k][i])<1e-9)&&!a.q[k].every((v,i)=>Math.abs(v+b.q[k][i])<1e-9))
const near=(actual,expected,tol=1e-7)=>assert.ok(Math.abs(actual-expected)<tol,`${actual} != ${expected} (±${tol})`)
test('01 · 53 named joints: exact parents, real positive-weight vertices and FK-deformed surface per joint',async()=>{
 const {host,bones,mesh,c,vert}=await mannequin(),{skinWeight:w,skinIndex:ix}=mesh.geometry.attributes
 assert.deepEqual(new Set(Object.keys(bones)),new Set(Object.keys(expected)));assert.equal(w.count,13886)
 const metrics=Object.fromEntries(Object.entries(bones).map(([k,b])=>[k,{parent:b.parent?.isBone?b.parent.name:null,directVertices:0,mass:0,descendants:0}]))
 const reference=[]
 for(let i=0;i<w.count;i++){
  reference.push(vert(i));let total=0;const found=new Set()
  for(let j=0;j<4;j++){const weight=w.getComponent(i,j),b=mesh.skeleton.bones[ix.getComponent(i,j)];assert.ok(b&&weight>=0&&Number.isFinite(weight));total+=weight;if(weight>0){metrics[b.name].mass+=weight;found.add(b.name)}}
  near(total,1,.00001);for(const k of found)metrics[k].directVertices++
 }
 const initial=c.state()
 for(const [k,b] of Object.entries(bones)){
  const m=metrics[k];assert.equal(m.parent,expected[k]);b.traverse(x=>{if(x!==b&&x.isBone)m.descendants++})
  c.rotate(k,'z',5);host.updateMatrixWorld(true)
  let moved=0,max=0;for(let i=0;i<w.count;i++){const d=reference[i].distanceTo(vert(i));if(d>1e-6)moved++;max=Math.max(max,d)}
  Object.assign(m,{rotatedVerticesOver1um:moved,maxDisplacementMeters:max})
  assert.ok(moved>0&&max>1e-4,k);assert.ok(k==='Root'?m.directVertices===0:m.directVertices>0)
  c.restore(initial)
 }
 assert.equal(metrics.Root.descendants,52);assert.equal(metrics.Root.rotatedVerticesOver1um,13886)
 evidence.R01={vertexCount:w.count,jointCount:53,byBone:metrics}
})
test('02 · Root translation moves actual skin once; pelvis translation is separate; save/reopen & invalid snapshot',async()=>{
 const {host,bones,c,vert}=await mannequin();const initial=c.state(),initialRoot=wp(bones.Root),vertex=vert(159)
 c.move('Root',V(.023,-.01,.018));const delta=V(.023,-.01,.018)
 near(wp(bones.Root).sub(initialRoot).distanceTo(delta),0);near(vert(159).sub(vertex).distanceTo(delta),0)
 const before=wp(bones.Root),hip=wp(bones.pelvis);c.move('pelvis',V(.01,-.02,0));near(wp(bones.Root).distanceTo(before),0)
 near(wp(bones.pelvis).sub(hip).distanceTo(V(.01,-.02,0)),0);const s=c.state(),reopened=vert(159)
 c.preset('自然站立');c.restore(s);near(vert(159).distanceTo(reopened),0)
 assert.throws(()=>c.restore({...s,locks:{hand_r:{kind:'wrist',p:[NaN,0,0],q:[0,0,0,1]}}}));assert.deepEqual(c.state(),s)
 assert.throws(()=>c.restore({...s,q:{missing:[0,0,0,1]}}));assert.throws(()=>validateCamera({p:[0,1,1],t:[0,1,1],zoom:1}))
 c.restore(initial);near(vert(159).distanceTo(vertex),0)
 evidence.R02={rootTranslationMeters:delta.toArray(),separatePelvisDisplacementMeters:[.01,-.02,0],snapshotRoundTrip:true,invalidRestoreAtomic:true}
})
test('03 · thirty direct local finger controls, ten independent whole digits and both calibrated hand poses',async()=>{
 const {c}=await mannequin(),initial=c.state()
 for(const s of sides)for(const d of digits){const chain=[1,2,3].map(i=>d+'_0'+i+'_'+s)
  for(const k of chain){c.rotate(k,'x',5);assert.deepEqual(changed(initial,c.state()),[k]);c.restore(initial)}
  c.finger(chain[1],1);const curled=c.state();const active=d==='thumb'?chain.slice(1):chain;assert.deepEqual(changed(initial,curled).sort(),active)
  c.finger(chain[1],-1);assert.equal(changed(curled,c.state()).length,active.length);c.restore(initial)
 }
 for(const s of sides){c.hand('hand_'+s,'握拳');assert.equal(changed(initial,c.state()).length,14);assert.ok(changed(initial,c.state()).every(k=>k.endsWith(s)));c.hand('hand_'+s,'放松');assert.deepEqual(changed(initial,c.state()),[])}
 evidence.R03={singleFK:30,digits:10,fistTargetsPerSide:15,fistNonRestRotationsPerSide:14,thumbProximalFistIsRest:true}
})
test('04 · torso, clavicles, hips, knees, ankle and forefoot FK each changes only the selected local quaternion',async()=>{
 const {c}=await mannequin(),initial=c.state(),fk=['Root','pelvis','spine_01','spine_02','spine_03','neck_01','head',...sides.flatMap(s=>['clavicle','upperarm','lowerarm','hand','thigh','calf','foot','ball'].map(k=>k+'_'+s))]
 for(const n of fk){for(const axis of ['x','y','z']){c.rotate(n,axis,5);assert.deepEqual(changed(initial,c.state()),[n]);c.restore(initial)}}
 evidence.R04={directControls:fk,totalLocalAxisChecks:fk.length*3}
})
test('05 · mirrored wrist/hand curls, reflected host and world lock/pole targets; mirror twice is involutive',async()=>{
 const {bones,c}=await mannequin()
 c.hand('hand_l','握拳');c.rotate('hand_l','z',12);let state=c.state();c.mirror('hand_l',false)
 const right=c.state().q.hand_r,left=state.q.hand_l;right.forEach((v,i)=>near(v,[left[0],-left[1],-left[2],left[3]][i]))
 c.rotate('model','y',20);c.rotate('Root','z',9);c.move('Root',V(.025,0,0));c.move('pelvis',V(.01,-.025,0));c.move('lowerarm_l',V(.1,0,.03));c.lock('hand_l','wrist');c.lock('foot_r','heel')
 state=c.state();const pl=wp(bones.hand_l);c.mirror('hand_l',true);const mirrored=c.state(),pr=wp(bones.hand_r)
 near(pr.distanceTo(V(-pl.x,pl.y,pl.z)),0,1e-6);near(mirrored.rotation[1],-state.rotation[1]);near(mirrored.position[0],-state.position[0])
 for(const [from,to] of [['hand_l','hand_r'],['foot_r','foot_l']]){assert.equal(mirrored.locks[to].kind,state.locks[from].kind);const p=state.locks[from].p;assert.deepEqual(mirrored.locks[to].p,[-p[0],p[1],p[2]])}
 assert.ok(mirrored.poles.hand_r)
 c.mirror('hand_r',true);const twice=c.state();assert.deepEqual(changed(state,twice),[]);assert.deepEqual(state.locks,twice.locks);assert.deepEqual(state.poles,twice.poles)
 evidence.R05={handWorldReflectionErrorMeters:pr.distanceTo(V(-pl.x,pl.y,pl.z)),reflectedLocks:Object.keys(mirrored.locks),roundTrip:true}
})
test('06 · real bilateral wrist/ankle IK: reach, saturation, invariant lengths, poles and coincident endpoints',async()=>{
 const {bones,c}=await mannequin();const samples={}
 for(const s of sides)for(const [prox,mid,end] of [['upperarm','lowerarm','hand'],['thigh','calf','foot']]){
  const [a,b,d]=[prox,mid,end].map(n=>bones[n+'_'+s]),u=wp(a).distanceTo(wp(b)),v=wp(b).distanceTo(wp(d))
  const target=wp(d).lerp(wp(a),.25).add(V(0,0,.025));c.move(end+'_'+s,target.clone().sub(wp(d)))
  const err=wp(d).distanceTo(target);near(err,0,.00002)
  const pin=wp(d),p=wp(b);c.move(mid+'_'+s,V(s==='l'?.12:-.12,0,.05));const drift=wp(d).distanceTo(pin);near(drift,0,.00002);assert.ok(wp(b).distanceTo(p)>.001)
  c.move(end+'_'+s,V(0,-8,3));near(wp(a).distanceTo(wp(d)),u+v,.00002);near(wp(a).distanceTo(wp(b)),u);near(wp(b).distanceTo(wp(d)),v)
  const result=solveTwoLink(a,b,d,wp(a),wp(b));assert.ok(Number.isFinite(result.error));near(wp(a).distanceTo(wp(d)),Math.abs(u-v),.00002)
  samples[end+'_'+s]={reachableErrorMeters:err,poleEndpointDriftMeters:drift,maxReachMeters:u+v}
 }
 evidence.R06=samples
})
test('07 · world wrist lock, sampled heel/sole/forefoot, pelvis compensation, placement and unlock',async()=>{
 const {bones,c,host}=await mannequin(),initial=c.state(),measurements={}
 for(const kind of ['wrist','sole','heel','forefoot']){
  c.restore(initial);const n=kind==='wrist'?'hand_l':'foot_l';c.lock(n,kind);const before=c.state().locks[n].p,goal=V().fromArray(before)
  c.move('pelvis',V(.006,-.025,.003));const err=c.contact(n,kind).distanceTo(goal);near(err,0,.0001)
  const q=wq(bones[n]);c.rotate(n,'x',5);const rotErr=c.contact(n,kind).distanceTo(goal);near(rotErr,0,.0001)
  if(kind==='sole')near(wq(bones[n]).angleTo(q),0,1e-6);else assert.ok(wq(bones[n]).angleTo(q)>.01)
  const locked=c.state();c.move(n,V(0,.01,0));assert.deepEqual(changed(locked,c.state()),[])
  c.lock(n,'off');c.move(n,V(0,.016,0));assert.ok(c.contact(n,kind).distanceTo(goal)>.001)
  c.restore(locked);near(c.contact(n,kind).distanceTo(goal),0,.0001)
  measurements[kind]={pelvisMotionDriftMeters:err,rotationDriftMeters:rotErr,worldAnchor:before}
 }
 c.restore(initial);c.move('Root',V(0,-.12,0));c.place('foot_l',.15);near(c.contact('foot_l','sole').y,.15,.0001)
 c.place('foot_l',0);near(c.contact('foot_l','sole').y,0,.0001);const floorHeight=c.contact('foot_l','sole').y
 c.restore(initial);c.lock('foot_l','heel');const legacy=c.state();delete legacy.supportVersion;delete legacy.pelvisOffset
 legacy.locks.foot_l.p=wp(bones.foot_l).add(V(0,-.055,-.035).applyQuaternion(wq(bones.foot_l))).toArray()
 const sample=c.contact('foot_l','heel');c.restore(legacy);c.hold();near(c.contact('foot_l','heel').distanceTo(sample),0,1e-6)
 evidence.R07={...measurements,floorHeight,legacyProxyLockUpgraded:true}
})
