import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import * as T from '../public/assets/pose3d/three.module.mjs'
import {GLTFLoader} from '../public/assets/pose3d/GLTFLoader.mjs'
import {mapHumanoid} from '../public/assets/pose3d/mapping.mjs'
import {createPoseControls} from '../public/assets/pose3d/kinematics.mjs'
import {createSupportTools,defaultProp,readSupport,supportBoxes,SUPPORT_POSES} from '../public/assets/pose3d/props.mjs'

globalThis.ProgressEvent??=class extends Event{constructor(type,init){super(type);Object.assign(this,init)}}
async function loadBody(){
 const gltf=await new GLTFLoader().parseAsync(readFileSync(new URL('../public/assets/pose3d/default-human.json',import.meta.url),'utf8'),'')
 const root=gltf.scene,host=new T.Group()
 root.updateMatrixWorld(true)
 const bounds=new T.Box3().setFromObject(root,true),center=bounds.getCenter(new T.Vector3())
 const scale=1.76/Math.max(...bounds.getSize(new T.Vector3()).toArray())
 root.scale.multiplyScalar(scale);root.position.add(new T.Vector3(-center.x,-bounds.min.y,-center.z).multiplyScalar(scale))
 host.add(root);host.updateMatrixWorld(true)
 const mapped=mapHumanoid(gltf,null),{bones}=mapped
 const ctrl=createPoseControls(host,bones,mapped)
 return {ctrl,bones,host,tools:createSupportTools(host,bones,ctrl)}
}
test('support configuration round-trips and constrains physical dimensions and contact roles',()=>{
 const chair=defaultProp('chair'),rail=defaultProp('rail')
 assert.deepEqual(readSupport(chair),chair)
 assert.equal(readSupport(undefined),null)
 assert.throws(()=>readSupport({...chair,height:.25}))
 assert.throws(()=>readSupport({...chair,x:Infinity}))
 assert.throws(()=>readSupport({...chair,contacts:['hand_l','hand_l']}))
 assert.throws(()=>readSupport({...rail,contacts:['seat']}))
 assert.throws(()=>readSupport({...rail,contacts:['hand_r']}))
 const b=supportBoxes(chair)
 const overlap=(a,b)=>a.min.every((v,i)=>v<b.max[i]&&b.min[i]<a.max[i])
 const seat=b.find(x=>x.id==='seat')
 assert.equal(b.length,10)
 assert.equal(seat.max[1],chair.height)
 assert.ok(overlap(seat,b.find(x=>x.id==='back')))
 assert.ok(b.filter(x=>x.id==='arm-post').every(post=>overlap(seat,post)&&b.some(rail=>rail.id.startsWith('hand')&&overlap(post,rail))))
 assert.equal(b.find(x=>x.id==='hand_r').max[1],chair.height+chair.railHeight)
 assert.equal(supportBoxes(rail)[0].max[1],rail.railHeight)
})
test('real built-in mesh supports five distinct seated presets and a standing handrail',async()=>{
 const {ctrl,tools}=await loadBody()
 assert.ok(tools.ready)
 const unique=new Set()
 for(const pose of SUPPORT_POSES){
  const prop=tools.preset(pose.id)
  const checked=tools.measure(prop)
  assert.equal(ctrl.limbAudit().length,4)
  assert.ok(ctrl.limbAudit().every(row=>!['drift','unavailable'].includes(row.status)),pose.id)
  assert.deepEqual(checked.contacts.map(x=>x.id),pose.contacts)
  assert.ok(checked.contacts.every(x=>x.ok&&Math.abs(x.gap)<.004),pose.id)
  assert.ok(checked.collision.maximumDepth<.004&&checked.collision.floorPenetration===0,pose.id)
  unique.add(JSON.stringify(ctrl.state().q))
 }
 assert.equal(unique.size,6)
 const right=tools.preset('rail-stand',{...defaultProp('rail'),x:-.44,side:'r'})
 assert.equal(right.contacts.at(-1),'hand_r')
 assert.ok(tools.measure(right).contacts.every(x=>x.ok))
})
test('unreachable supports roll back, existing wrist locks protect before a manual snap, and imported mesh does not guess support',async()=>{
 const {ctrl,bones,host,tools}=await loadBody()
 const chair=tools.preset('chair-left')
 ctrl.lock('hand_l','wrist')
 const initial=ctrl.state()
 assert.throws(()=>tools.align(chair,'hand_l'),/已锁定/)
 assert.deepEqual(ctrl.state(),initial)
 assert.throws(()=>tools.preset('rail-stand',{...defaultProp('rail'),x:1.8,z:1.6}),/可达范围|穿插/)
 const stable=x=>JSON.parse(JSON.stringify(x,(_,value)=>typeof value==='number'?Number(value.toFixed(12)):value))
 assert.deepEqual(stable(ctrl.state()),stable(initial))
 const shifted=tools.measure({...chair,x:1.8})
 assert.ok(shifted.contacts.some(x=>x.id==='seat'&&!x.ok&&x.gap===null))
 assert.deepEqual(createSupportTools(host,bones,ctrl,{enabled:false}).measure(chair),{available:false,contacts:[],collision:null})
})

test('live anchor audit isolates all four displaced contacts, reads only, and never treats missing locks as a pass',async()=>{
 const {ctrl}=await loadBody()
 assert.ok(ctrl.limbAudit().every(x=>x.status==='unlocked'))
 for(const [id,kind] of Object.entries({hand_l:'wrist',hand_r:'wrist',foot_l:'sole',foot_r:'heel'})) ctrl.lock(id,kind)
 const before=ctrl.state()
 assert.ok(ctrl.limbAudit().every(x=>x.status==='ok' && x.gap<1e-6))
 for(const id of Object.keys(before.locks)){
  const offset=structuredClone(before)
  offset.locks[id].p[0]+=.024
  ctrl.restore(offset)
  const current=ctrl.state()
  const report=ctrl.limbAudit()
  const drift=report.filter(m=>m.status==='drift')
  assert.deepEqual(drift.map(row=>row.id),[id])
  assert.ok(Math.abs(drift[0].gap-.024)<1e-5)
  assert.deepEqual(ctrl.state(),current)
 }
 ctrl.restore(before)
 ctrl.lock('foot_l','forefoot')
 assert.equal(ctrl.limbAudit().find(x=>x.id==='foot_l').status,'ok')
 const noBones=createPoseControls(new T.Group(),{},{supported:false})
 assert.ok(noBones.limbAudit().every(x=>x.status==='unavailable'))
})
