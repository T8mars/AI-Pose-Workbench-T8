import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {Vector3} from '../public/assets/pose3d/three.module.mjs'
import {prepareGLB,inspectGLB} from '../public/assets/pose3d/import.mjs'
import {mapHumanoid} from '../public/assets/pose3d/mapping.mjs'

globalThis.self??=globalThis
globalThis.ProgressEvent??=class {constructor(type,opts){this.type=type;Object.assign(this,opts)}}
const json=fs.readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8')
const sha=buf=>createHash('sha256').update(new Uint8Array(buf)).digest('hex')
// All fixture variants use the shipped 13,886-vertex, 27,676-triangle weighted GLB geometry.
function packet(change=()=>{}){
 const d=JSON.parse(json),bin=Buffer.from(d.buffers[0].uri.split(',')[1],'base64')
 delete d.buffers[0].uri;change(d,bin)
 const b=Buffer.from(JSON.stringify(d)),n=Math.ceil(b.length/4)*4,t=Buffer.alloc(28+n+bin.length)
 for(const [off,val] of [[0,0x46546c67],[4,2],[8,t.length],[12,n],[16,0x4e4f534a],[20+n,bin.length],[24+n,0x004e4942]])t.writeUInt32LE(val,off)
 t.fill(32,20,20+n);b.copy(t,20);bin.copy(t,28+n);return t.buffer.slice(t.byteOffset,t.byteOffset+t.byteLength)
}
function aliases(n,vrm){
 const sides={l:'Left',r:'Right'}
 const torso={pelvis:'Hips',spine_01:'Spine',spine_02:vrm?'Chest':'Spine1',spine_03:vrm?'UpperChest':'Spine2',neck_01:'Neck',head:'Head'}
 const m=n.match(/^(\w+)_0([123])_([lr])$/),k=n.match(/^(\w+)_([lr])$/)
 if(m){let f=m[1]==='pinky'&&vrm?'Little':m[1][0].toUpperCase()+m[1].slice(1)
  if(vrm)return sides[m[3]]+f+(vrm===1&&f==='Thumb'?['Metacarpal','Proximal','Distal']:['Proximal','Intermediate','Distal'])[+m[2]-1]
  return sides[m[3]]+'Hand'+f+m[2]}
 if(torso[n])return torso[n]
 if(k)return sides[k[2]]+({clavicle:'Shoulder',upperarm:vrm?'UpperArm':'Arm',lowerarm:vrm?'LowerArm':'ForeArm',hand:'Hand',thigh:vrm?'UpperLeg':'UpLeg',calf:vrm?'LowerLeg':'Leg',foot:'Foot',ball:vrm?'Toes':'ToeBase'})[k[1]]
}
function vrmModel(d,version){
 const ext=version===1?'VRMC_vrm':'VRM',entries=[]
 d.nodes.forEach((node,i)=>{let n=aliases(node.name,version===1?1:2);if(n)entries.push([n[0].toLowerCase()+n.slice(1),i]);node.name='ExporterNode_'+i})
 d.extensions={[ext]:{humanoid:{humanBones:version===1?Object.fromEntries(entries.map(([k,node])=>[k,{node}])):entries.map(([bone,node])=>({bone,node}))}}}
 d.extensionsRequired=[ext];d.extensionsUsed=[ext]
}
async function classify(buf){
 const before=sha(buf),intake=prepareGLB(buf), gltf=await new GLTFLoader().parseAsync(intake.data,'')
 const result=mapHumanoid(gltf,intake)
 assert.equal(sha(buf),before,'intake must leave original GLB bytes intact')
 return {intake,gltf,...result}
}
async function actualMeshMotion(gltf,bone){
 let mesh;gltf.scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o})
 assert.ok(mesh)
 const positions=()=>{gltf.scene.updateMatrixWorld(true);mesh.skeleton.update();return Array.from({length:mesh.geometry.attributes.position.count},(_,i)=>mesh.getVertexPosition(i,new Vector3()))}
 const initial=positions();bone.rotateZ(.37);const changed=positions()
 return changed.filter((p,i)=>p.distanceToSquared(initial[i])>1e-9).length
}
test('14 · maps embedded T8 and Mixamo GLB by verified topology, canonical keys drive actual weighted vertices',async()=>{
 const embedded=await new GLTFLoader().parseAsync(json,'')
 const builtin=mapHumanoid(embedded)
 assert.deepEqual(builtin.capabilities,{calibrated:true,hand:{l:true,r:true}})
 assert.equal(Object.keys(builtin.bones).length,53)
 assert.equal(builtin.bones.Root,builtin.bones.pelvis.parent)
 assert.equal(await actualMeshMotion(embedded,builtin.bones.Root),13886)
 const external=await classify(packet())
 assert.equal(external.kind,'可摆姿 · 兼容人形骨架');assert.equal(external.intake.data.byteLength,packet().byteLength)
 const mix=await classify(packet(d=>{for(const node of d.nodes){const name=aliases(node.name,false);if(name)node.name='mixamorig:'+name}}))
 assert.equal(mix.supported,true);assert.match(mix.kind,/别名/);assert.deepEqual(mix.missing,[])
 assert.equal(mix.intake.document.nodes[mix.gltf.parser.associations.get(mix.bones.lowerarm_l).nodes].name,'mixamorig:LeftForeArm')
 const moved=await actualMeshMotion(mix.gltf,mix.bones.lowerarm_l)
 assert.ok(moved>100);console.log('14: Mixamo mapped=53 movedVertices='+moved+'/13886')
})
test('14 · unrelated nodes named Root are not structural controls',async()=>{
 const nonDeclared=await classify(packet(d=>{delete d.skins[0].skeleton}))
 assert.equal(nonDeclared.supported,true);assert.equal(nonDeclared.bones.Root,undefined)
 const pelvisRoot=await classify(packet(d=>{d.skins[0].skeleton=d.nodes.findIndex(n=>n.name==='pelvis')}))
 assert.equal(pelvisRoot.supported,true);assert.equal(pelvisRoot.bones.Root,undefined)
})
test('14 · VRM 0.x/1.0 metadata binds opaque node IDs including version-specific thumb segments',async()=>{
 for(const version of [0,1]){
  const s=await classify(packet(d=>vrmModel(d,version)))
  assert.equal(s.supported,true);assert.equal(s.missing.length,0);assert.match(s.kind,new RegExp('VRM '+version))
  assert.deepEqual(s.capabilities.hand,{l:true,r:true})
  const id=s.gltf.parser.associations.get(s.bones.thumb_02_l).nodes
  assert.equal(JSON.parse(json).nodes[id].name,'thumb_02_l')
 }
})
test('15 · one missing core, ambiguous names, crossed arm hierarchy and damaged semantic declaration are not guessed',async()=>{
 const wrist=d=>d.nodes.find(n=>n.name==='hand_l')
 const changes=[
  [d=>{wrist(d).name='Bone007'},/hand_l/],
  [d=>{d.nodes.find(n=>n.name==='hand_r').name='LeftHand'},/不唯一/],
  [d=>{let a=wrist(d),id=d.nodes.indexOf(a),l=d.nodes.find(n=>n.children?.includes(id));l.children=l.children.filter(i=>i!==id);d.nodes.find(n=>n.name==='lowerarm_r').children.push(id)},/层级/],
  [d=>{vrmModel(d,1);d.extensions.VRMC_vrm.humanoid.humanBones.rightHand.node=d.extensions.VRMC_vrm.humanoid.humanBones.leftHand.node},/重复/]
 ]
 for(const [mutate,message] of changes){const a=await classify(packet(mutate));assert.equal(a.supported,false);assert.equal(a.kind,'仅构图 · 骨架尚未映射');assert.match(a.detail,message);assert.deepEqual(Object.keys(a.bones),[])}
})
test('15 · partial skeleton actually lacking finger joints remains body-posable; no fabricated hand gestures',async()=>{
 const a=await classify(packet((d,bin)=>{
  const sk=d.skins[0],indices=sk.joints, finger=id=>/^(thumb|index|middle|ring|pinky)_/.test(d.nodes[id]?.name)
  const keep=indices.filter(id=>!finger(id)),attr=d.meshes[0].primitives[0].attributes, ix=d.accessors[attr.JOINTS_0],start=d.bufferViews[ix.bufferView].byteOffset
  const hand=Object.fromEntries(['l','r'].map(side=>[side,d.nodes.findIndex(n=>n.name==='hand_'+side)]))
  for(let i=0;i<ix.count*4;i++){const at=start+i*2,old=indices[bin.readUInt16LE(at)],newIndex=keep.indexOf(finger(old)?hand[d.nodes[old].name.slice(-1)]:old);bin.writeUInt16LE(newIndex,at)}
  const mat=d.accessors[sk.inverseBindMatrices],off=d.bufferViews[mat.bufferView].byteOffset,oldBytes=Buffer.from(bin.subarray(off,off+mat.count*64))
  keep.forEach((id,k)=>oldBytes.copy(bin,off+k*64,indices.indexOf(id)*64,(indices.indexOf(id)+1)*64))
  for(const n of d.nodes)if(n.children)n.children=n.children.filter(i=>!finger(i))
  sk.joints=keep;mat.count=keep.length
 }))
 assert.equal(a.supported,true);assert.equal(Object.keys(a.bones).length,23);assert.equal(a.missing.length,30);assert.match(a.detail,/thumb_01_l/)
 assert.deepEqual(a.capabilities.hand,{l:false,r:false});assert.ok(a.bones.hand_r);assert.equal(a.bones.index_01_r,undefined)
 console.log('15: partial mapped=23 missing=30 handPresets=false/false')
})
test('15 · optional VRM toes/chest/neck/shoulders not required; mapped IK preserved without applying bad local presets',async()=>{
 const s=await classify(packet(d=>{vrmModel(d,1);const h=d.extensions.VRMC_vrm.humanoid.humanBones;for(const k of Object.keys(h))if(/^(upperChest|chest|neck|leftShoulder|rightShoulder|leftToes|rightToes)$/.test(k))delete h[k]}))
 assert.equal(s.supported,true);assert.ok(s.bones.foot_l);assert.equal(s.bones.ball_l,undefined);assert.equal(s.capabilities.calibrated,false)
 const rotated=await classify(packet(d=>{d.nodes.find(n=>n.name==='lowerarm_l').rotation=[0,0,Math.sin(.15),Math.cos(.15)]}))
 assert.equal(rotated.supported,true);assert.equal(rotated.capabilities.calibrated,false);assert.equal(rotated.capabilities.hand.l,false)
})
test('16 · static visible mesh remains geometry-only; armature with no bound mesh is reported separately',async()=>{
 const s=await classify(packet(d=>{d.nodes=[{mesh:0}];delete d.skins;const p=d.meshes[0].primitives[0];delete p.attributes.JOINTS_0;delete p.attributes.WEIGHTS_0}))
 assert.equal(s.kind,'仅构图 · 静态网格');assert.equal(s.intake.declared,false)
 let verts=0;s.gltf.scene.traverse(o=>{if(o.isMesh)verts+=o.geometry.attributes.position.count});assert.equal(verts,13886)
 const unbound=await classify(packet(d=>{delete d.nodes[0].skin}))
 assert.equal(unbound.kind,'仅构图 · 无有效蒙皮');assert.equal(unbound.supported,false)
 console.log('16: static visible vertices='+verts+'; orphan skeleton classified unbound')
})
test('17 · zero weights, wrong indices, absent weights, singular bind matrices: immutable source, unskinned display-only copy',async()=>{
 for(const [idx,change] of [
  [0,(d,b)=>{const a=d.accessors[d.meshes[0].primitives[0].attributes.WEIGHTS_0];b.fill(0,d.bufferViews[a.bufferView].byteOffset,d.bufferViews[a.bufferView].byteOffset+16)}],
  [1,(d,b)=>{const a=d.accessors[d.meshes[0].primitives[0].attributes.JOINTS_0];b.writeUInt16LE(65000,d.bufferViews[a.bufferView].byteOffset)}],
  [2,d=>{delete d.meshes[0].primitives[0].attributes.WEIGHTS_0}],
  [3,(d,b)=>{const off=d.bufferViews[d.accessors[d.skins[0].inverseBindMatrices].bufferView].byteOffset;b.fill(0,off,off+64)}]
 ]){
  const buf=packet(change),s=await classify(buf)
  assert.equal(s.supported,false);assert.equal(s.kind,'仅构图 · 无有效蒙皮');assert.notEqual(s.intake.data,buf)
  const view=inspectGLB(s.intake.data);assert.equal(view.skins,undefined);assert.ok(inspectGLB(buf).skins.length)
  let drawable=0;s.gltf.scene.traverse(n=>{assert.ok(!n.isSkinnedMesh);if(n.isMesh)drawable+=n.geometry.attributes.position.count})
  assert.equal(drawable,13886);console.log('17.'+idx+': '+s.intake.error+'; staticVertices='+drawable)
 }
})

