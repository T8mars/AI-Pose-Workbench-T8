// Local preview on the bundled, calibrated T8 body only. Conservative vetoes,
// not a proof of anatomical correctness. Never swap a whole pose to fix a limb.
import * as T from './three.module.mjs'
import {skinComponent} from './skin-attributes.mjs'
import {POSE_PRESET_BY_ID} from './pose-presets.mjs'
import {supportBoxes,CONTACT_TOLERANCE} from './props.mjs'

const arm=/^(clavicle|upperarm|lowerarm|hand|thumb_0[123]|index_0[123]|middle_0[123]|ring_0[123]|pinky_0[123])_[lr]$/
export function armKeys(bones,side){
 if(side!=='l'&&side!=='r')throw Error('请选择左臂或右臂。')
 const ids=Object.keys(bones).filter(id=>arm.test(id)&&id.endsWith('_'+side))
 if(ids.length!==19||Object.keys(bones).length!==53)throw Error('仅支持完整的内置人体骨架。')
 return ids
}
const wp=b=>b.getWorldPosition(new T.Vector3())
const obstacle=(center,size)=>new T.Box3().setFromCenterAndSize(new T.Vector3(...center),new T.Vector3(...size))

// In addition to the floor and prop checks, intersect skinned hand/forearm
// triangles against faces entirely unaffected by this arm. Narrow the spatial
// index to the actual swept bounds (no permanent tree or per-frame work).
const buildTree=(fs)=>{
 const box=new T.Box3()
 for(const f of fs)box.union(f.box)
 if(fs.length<=10)return {box,fs}
 const size=box.getSize(new T.Vector3()),axis=size.x>=size.y&&size.x>=size.z?'x':size.z>=size.y?'z':'y'
 fs.sort((a,b)=>(a.box.min[axis]+a.box.max[axis])-(b.box.min[axis]+b.box.max[axis]))
 const mid=Math.floor(fs.length/2)
 return {box,a:buildTree(fs.slice(0,mid)),b:buildTree(fs.slice(mid))}
}
const d=new T.Vector3(),a1=d.clone(),a2=d.clone(),h=d.clone(),s=d.clone(),q=d.clone()
// Möller–Trumbore, segment parameter restricted to (0,1), exclude tangencies & edges.
const eps=1e-6
function pierces(start,end,[a,b,c]){
 d.subVectors(end,start);a1.subVectors(b,a);a2.subVectors(c,a);h.crossVectors(d,a2)
 const det=a1.dot(h);if(Math.abs(det)<1e-14)return false
 s.subVectors(start,a)
 const u=s.dot(h)/det;if(u<=eps||u>=1-eps)return false
 q.crossVectors(s,a1)
 const v=d.dot(q)/det;if(v<=eps||u+v>=1-eps)return false
 const t=a2.dot(q)/det
 return t>eps&&t<1-eps
}
function hit(f,g){
 for(let n=0;n<3;n++)if(pierces(f.ps[n],f.ps[(n+1)%3],g.ps)||pierces(g.ps[n],g.ps[(n+1)%3],f.ps))return true
 return false
}
function walk(f,node,out){
 if(!f.box.intersectsBox(node.box))return
 if(node.fs){for(const g of node.fs){
  if(f.box.intersectsBox(g.box)&&hit(f,g))out.set(f.i,g.i)
 }return}
 walk(f,node.a,out);walk(f,node.b,out)
}

function skinProbe(host,bones){
 const meshes=[]
 host.traverse(m=>{if(m.isSkinnedMesh)meshes.push(m)})
 if(meshes.length!==1)throw Error('此模型没有内置人体的蒙皮。')
 const sk=meshes[0],geo=sk.geometry,{position,skinWeight,skinIndex}=geo.attributes
 const xyz=Array.from({length:position.count},()=>new T.Vector3())
 const sourceIndex=geo.index.array,N=sourceIndex.length/3
 const inverse=new Map(Object.entries(bones).map(([name,bone])=>[bone,name]))
 const influence=xyz.map((_,j)=>Array.from({length:4},(_,k)=>[
  inverse.get(sk.skeleton.bones[skinComponent(skinIndex,j,k)]),skinComponent(skinWeight,j,k)
 ]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]))
 const triangles=Array.from({length:N},(_,i)=>{
  const verts=[sourceIndex[i*3],sourceIndex[i*3+1],sourceIndex[i*3+2]]
  return {i,verts,ps:verts.map(j=>xyz[j]),dom:verts.map(j=>influence[j][0][0]),box:new T.Box3()}
 })
 const all=xyz.map((_,i)=>i)
 const groups=new Map()
 function group(side){
  if(groups.has(side))return groups.get(side)
  const keys=new Set(armKeys(bones,side))
  const armIds=all.filter(j=>influence[j].some(([n])=>keys.has(n)))
  const set=new Set(armIds)
  const moving=triangles.filter(f=>f.dom.every(n=>keys.has(n)&&!/^(clavicle|upperarm)_/.test(n)))
  const fixed=triangles.filter(f=>!f.verts.some(n=>set.has(n)))
  const surface=triangles.filter(f=>f.dom.some(n=>keys.has(n)))
  if(!moving.length||!fixed.length||!armIds.length)throw Error('无法核验手臂表面。')
  groups.set(side,{armIds,moving,fixed,surface})
  return groups.get(side)
 }
 const triangle=new T.Triangle()
 function measure(side,boxes){
  const {armIds,moving,fixed,surface}=group(side)
  host.updateMatrixWorld(true);sk.skeleton.update()
  const bounds=new T.Box3()
  for(const j of all){
   sk.getVertexPosition(j,xyz[j]).applyMatrix4(sk.matrixWorld)
   bounds.expandByPoint(xyz[j])
  }
  const zone=new T.Box3()
  for(const j of armIds)zone.expandByPoint(xyz[j])
  if(!Number.isFinite(zone.min.y)||!Number.isFinite(bounds.max.lengthSq()+bounds.min.lengthSq()))throw Error('人体坐标异常。')
  const around=[]
  for(const face of fixed)if(face.box.setFromPoints(face.ps).intersectsBox(zone))around.push(face)
  const pairs=new Map()
  if(around.length){
   const tree=buildTree(around)
   for(const face of moving){face.box.setFromPoints(face.ps);walk(face,tree,pairs)}
  }
  const touches=boxes.some(box=>box.intersectsBox(zone)&&surface.some(f=>box.intersectsTriangle(triangle.set(...f.ps))))
  return {min:zone.min.y,pairs:pairs.size,touches,bounds}
 }
 return measure
}

export function createArmTransfer(host,bones,ctrl){
 const measure=skinProbe(host,bones)
 function setup(side,id,options={}){
  if(!POSE_PRESET_BY_ID.has(id))throw Error('没有这个手臂预设。')
  const keys=armKeys(bones,side)
  const wrist='hand_'+side
  const {stage=0,support}=options
  const boxes=supportBoxes(support).map(b=>obstacle(b.center,b.size))
  if(stage>.001)boxes.push(obstacle([-.25,stage/2,.14],[.64,stage,.5]))
  const previous=ctrl.state(),others=Object.keys(bones).filter(n=>!keys.includes(n))
  const old=others.map(k=>wp(bones[k])),priorWrist=wp(bones[wrist])
  const locked=Object.keys(previous.locks)
  return ctrl.trial(()=>{
   const base=measure(side,boxes.map(b=>b.clone().expandByScalar(CONTACT_TOLERANCE)))
   ctrl.preset(id)
   const full=ctrl.state()
   const local=structuredClone(previous)
   for(const key of keys)local.q[key]=full.q[key]
   // Old pole coordinates belong to the original elbow. Reuse the new bend
   // plane on the next drag, not a pole from a different world-space pose.
   delete local.poles[wrist]
   ctrl.restore(local)
   const check=measure(side,boxes)
   const shift=wp(bones[wrist]).distanceTo(priorWrist)
   const drift=Math.max(...others.map((n,i)=>wp(bones[n]).distanceTo(old[i])))
   const warnings=[]
   if(previous.locks[wrist])warnings.push('手腕已固定，请先解锁手腕。')
   if(support?.contacts?.includes(wrist)||base.min<CONTACT_TOLERANCE||base.touches)
    warnings.push('这侧手臂可能在支撑身体，请先调整支撑。')
   if(check.min<-.005)warnings.push('借用后手臂可能穿过地面。')
   if(check.pairs>0)warnings.push('前臂或手部与身体有穿插风险。')
   if(check.touches)warnings.push('借用后手臂可能穿过道具。')
   if(!Number.isFinite(drift)||drift>1e-7||ctrl.limbAudit().some(l=>l.id!==wrist&&l.status==='drift'))
    warnings.push('其他关节或固定点有偏移，请先检查。')
   if(keys.every(n=>Math.abs(new T.Quaternion(...previous.q[n]).dot(new T.Quaternion(...full.q[n])))>1-1e-12))
    warnings.push('这侧手臂与当前动作相同。')
   return {before:previous,local,full,keys,warnings,shift,drift,kept:locked.length,
    lowest:check.min,crossings:check.pairs,bounds:base.bounds.union(check.bounds)}
  })
 }
 function apply(side,id,options){
  const result=setup(side,id,options)
  if(result.warnings.length)throw Error(result.warnings.join(' '))
  ctrl.installArm(side,result.keys,result.local.q)
 }
 return {setup,apply}
}
