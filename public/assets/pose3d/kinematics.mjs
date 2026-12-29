import {skinComponent} from './skin-attributes.mjs'
import * as T from './three.module.mjs'
import {HAND_PRESETS} from './hand-poses.mjs'
import {POSE_PRESET_BY_ID} from './pose-presets.mjs'

const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z), Q=()=>new T.Quaternion()
const wp=b=>b.getWorldPosition(V()), wq=b=>b.getWorldQuaternion(Q()), rad=T.MathUtils.degToRad
const digits=['thumb','index','middle','ring','pinky']
const endPattern=/^(hand|foot)_[lr]$/, side=n=>n.slice(-1)
const flip=n=>n.endsWith('_l')?n.slice(0,-1)+'r':n.endsWith('_r')?n.slice(0,-1)+'l':n
const flipP=p=>[-p[0],p[1],p[2]],flipQ=q=>[q[0],-q[1],-q[2],q[3]]
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)
const quat=v=>vec(v,4)&&Math.abs(Math.hypot(...v)-1)<.02
// Keep history replay byte-stable for unit rotations from this editor.
// Imported values outside the floating point tolerance still need normalizing.
function readRotation(q,array){q.fromArray(array);if(Math.abs(q.lengthSq()-1)>1e-12)q.normalize()}
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
export function validateCamera(c){
 if(!c||!vec(c.p,3)||!vec(c.t,3)||!(Number.isFinite(c.zoom)&&c.zoom>0)||V().fromArray(c.p).distanceToSquared(V().fromArray(c.t))<1e-16)throw Error('场景机位无效')
}
function setWorldQ(b,q){b.quaternion.copy(wq(b.parent).invert().multiply(q)).normalize();b.updateWorldMatrix(false,true)}
function turn(b,from,to){
 if(from.lengthSq()>1e-16&&to.lengthSq()>1e-16)setWorldQ(b,Q().setFromUnitVectors(from.normalize(),to.normalize()).multiply(wq(b)))
}
function chain(end){const s=side(end);return (end.startsWith('hand')?['upperarm','lowerarm']:['thigh','calf']).map(n=>n+'_'+s)}
function planar(v,normal){return v.addScaledVector(normal,-v.dot(normal))}

// Stateless analytic two-link IK; no stretching or changes to any bone's bind translation.
export function solveTwoLink(a,b,c,target,pole,leg=false){
 const o=wp(a),m=wp(b),e=wp(c),u=m.distanceTo(o),v=e.distanceTo(m),dir=target.clone().sub(o),want=dir.length()
 if(u<1e-7||v<1e-7)return null
 if(want<1e-8){dir.copy(e).sub(o);if(dir.lengthSq()<1e-16)dir.copy(m).sub(o)}
 dir.normalize()
 const eps=Math.min(u,v)*1e-6, d=T.MathUtils.clamp(want,Math.abs(u-v)+eps,u+v-eps)
 let ortho=planar((pole||m).clone().sub(o),dir)
 if(ortho.lengthSq()<1e-10){ortho=planar(V(0,0,leg?1:-1),dir);if(ortho.lengthSq()<1e-10)ortho=planar(V(0,1,0),dir)}
 ortho.normalize()
 const x=(u*u-v*v+d*d)/(2*d),y=Math.sqrt(Math.max(0,u*u-x*x))
 const mid=o.clone().addScaledVector(dir,x).addScaledVector(ortho,y),dest=o.clone().addScaledVector(dir,d)
 turn(a,m.clone().sub(o),mid.sub(o));turn(b,wp(c).sub(wp(b)),dest.sub(wp(b)))
 return {error:wp(c).distanceTo(target),nearStraight:d>u+v-.003,pole:o.clone().addScaledVector(ortho,u)}
}

// Find real foot support vertices in the bind mesh. Each locator follows deformation, including ankle/toe rotation.
// Unknown/unweighted feet fall back to actual joint centers; no mannequin-sized offsets or fictitious toes.
function supportVertices(host,bones){
 const result={}
 host.traverse(mesh=>{
  if(!mesh.isSkinnedMesh)return
  const {skinIndex:ix,skinWeight:w}=mesh.geometry.attributes
  if(!ix||!w)return
  for(const s of ['l','r']){
   const foot=bones['foot_'+s],ball=bones['ball_'+s];if(!foot)continue
   const js=new Set([foot,ball].filter(Boolean).map(b=>mesh.skeleton.bones.indexOf(b)).filter(i=>i>=0))
   if(!js.size)continue
   const ankle=wp(foot),forward=ball?wp(ball).sub(ankle):V(0,0,1);forward.y=0
   if(forward.lengthSq()<1e-10)forward.set(0,0,1)
   forward.normalize();const points=[];let front=-Infinity,back=Infinity
   for(let i=0;i<ix.count;i++){
    let weight=0;for(let k=0;k<4;k++)if(js.has(skinComponent(ix,i,k)))weight+=skinComponent(w,i,k)
    if(weight<.6)continue
    const p=mesh.getVertexPosition(i,V()).applyMatrix4(mesh.matrixWorld),d=p.clone().sub(ankle).dot(forward)
    points.push({i,y:p.y,d});front=Math.max(front,d);back=Math.min(back,d)
   }
   if(!points.length)continue
   const group=result['foot_'+s]||=(Object.create(null))
   for(const kind of ['sole','heel','forefoot']){
    const threshold=back+(front-back)*(kind==='heel'?.35:.6)
    const p=points.reduce((best,p)=>(kind==='sole'||(kind==='heel'?p.d<=threshold:p.d>=threshold))&&(!best||p.y<best.y)?p:best,null)
    if(p&&(!group[kind]||p.y<group[kind].y))group[kind]={mesh,i:p.i,y:p.y}
   }
  }
 })
 return result
}

export function createPoseControls(host,bones,{supported=true,capabilities={calibrated:true,hand:{l:true,r:true}},say=()=>{}}={}){
 const rests=Object.fromEntries(Object.entries(bones).map(([k,b])=>[k,b.quaternion.clone()]))
 const bodyKeys=new Map(Object.entries(bones).map(([k,b])=>[b,k]))
 const restPelvis=bones.pelvis?.position.clone(),supports=supported?supportVertices(host,bones):{}
 const sourceBones=new Map(),sourceRest=new Map();let extra=new Set()
 host.traverse(o=>{if(o.isBone){sourceBones.set(o.name,sourceBones.has(o.name)?null:o);sourceRest.set(o,o.quaternion.clone())}})
 let locks={},poles={}
 function solve(end,target,pole){
  if(!endPattern.test(end))return
  const [an,bn]=chain(end),a=bones[an],b=bones[bn],c=bones[end];if(!a||!b||!c)return
  const r=solveTwoLink(a,b,c,target,pole||(poles[end]&&V().fromArray(poles[end])),end.startsWith('foot'))
  if(r?.nearStraight&&!poles[end])poles[end]=r.pole.toArray()
  if(r&&r.error>.008)say('已到肢体可达边界，不会拉长骨骼。')
 }
 function contact(n,kind){
  const anchor=supports[n]?.[kind]
  if(anchor){anchor.mesh.updateWorldMatrix(true,false);host.updateMatrixWorld(true);return anchor.mesh.getVertexPosition(anchor.i,V()).applyMatrix4(anchor.mesh.matrixWorld)}
  const bone=kind==='forefoot'?bones[n.replace('foot','ball')]:bones[n]
  return wp(bone)
 }
 function canLock(n,k){
  if(!endPattern.test(n)||!bones[n])return false
  return n.startsWith('hand')?k==='wrist':k==='heel'||k==='sole'||k==='forefoot'&&!!bones[n.replace('foot','ball')]
 }
 // Measure the exact constraint anchor. A toe / heel target is not the ankle
 // bone and may be several inches from it even on a perfectly posed mesh.
 function limbAudit(){
  host.updateMatrixWorld(true)
  return ['hand_l','hand_r','foot_l','foot_r'].map(id=>{
   const lock=locks[id]
   if(!supported||!bones[id])return {id,status:'unavailable'}
   if(!lock)return {id,status:'unlocked'}
   const gap=contact(id,lock.kind).distanceTo(V().fromArray(lock.p))
   if(!Number.isFinite(gap))throw Error('无法量测手脚锁点。')
   return {id,kind:lock.kind,gap,status:gap>.015?'drift':'ok'}
  })
 }
 function hold(){
  for(const [n,l] of Object.entries(locks)){
   const b=bones[n],goal=V().fromArray(l.p)
   if(l.kind==='wrist'){if(wp(b).distanceToSquared(goal)>1e-12)solve(n,goal)}
   else{
    // Keep a heel/toe point pinned without consuming the user's ankle rotation.
    // Compensate the new parent rotation in local space after each two-link solve.
    const orient=l.kind==='sole'?Q().fromArray(l.q):wq(b)
    for(let i=0;i<6;i++){
     setWorldQ(b,orient);const err=goal.clone().sub(contact(n,l.kind));if(err.lengthSq()<1e-12)break
     solve(n,wp(b).add(err))
    }
    setWorldQ(b,orient)
   }
   if(contact(n,l.kind).distanceTo(goal)>.015)say('锁点超出当前姿势可达范围，请移动骨盆或解除锁定。')
  }
 }
 function lock(n,k){
  if(k==='off'){delete locks[n];return}
  if(!supported||!canLock(n,k))return
  locks[n]={kind:k,p:contact(n,k).toArray(),q:wq(bones[n]).toArray()}
 }
 function place(n,height,x,z){
  if(!supported||!/^foot_[lr]$/.test(n)||!bones[n])return
  delete locks[n];const p=contact(n,'sole'),target=p.clone();target.y=height
  if(Number.isFinite(x)&&Number.isFinite(z)){target.x=x;target.z=z}
  const orient=wq(bones[n]);const calf=bones['calf_'+side(n)]
  for(let i=0;i<6;i++){const delta=target.clone().sub(contact(n,'sole'));if(delta.lengthSq()<1e-12)break
   solve(n,wp(bones[n]).add(delta),wp(calf).add(V(0,0,.25)));setWorldQ(bones[n],orient)}
  hold()
 }
 function move(n,delta){
  if(!supported||!bones[n])return
  if(n==='Root')host.position.add(delta)
  else if(n==='pelvis'){
   const b=bones.pelvis,p=b.parent.worldToLocal(wp(b).add(delta));b.position.copy(p)
  }else if(endPattern.test(n)){
   if(locks[n]){say(n.startsWith('hand')?'这只手腕已锁定，解锁后才能移动。':'这只脚已锁定，解锁后才能移动。');return}
   solve(n,wp(bones[n]).add(delta))
  }else if(/^(lowerarm|calf)_/.test(n)){
   const end=(n.startsWith('calf')?'foot_':'hand_')+side(n);const pole=wp(bones[n]).add(delta);poles[end]=pole.toArray();solve(end,wp(bones[end]),pole)
  }else{
   let parent=bones[n].parent;while(parent&&!bodyKeys.has(parent))parent=parent.parent
   if(parent){const from=wp(bones[n]).sub(wp(parent));turn(parent,from.clone(),from.add(delta))}
  }
  host.updateMatrixWorld(true);hold()
 }
 function rotate(n,axis,degrees){
  if(!['x','y','z'].includes(axis)||!Number.isFinite(degrees))return
  const axisVec=V(+(axis==='x'),+(axis==='y'),+(axis==='z'))
  if(n==='model'){host.rotateOnAxis(axisVec,rad(degrees))}
  else if(supported&&bones[n]){
   const b=bones[n],before=b.quaternion.clone();b.rotateOnAxis(axisVec,rad(degrees))
   const limit=/^(calf|lowerarm)_/.test(n)?155:n==='head'?85:n.startsWith('hand_')?95:n.startsWith('foot_')?68:/_0[123]_[lr]$/.test(n)?115:180
   if(rests[n].angleTo(b.quaternion)>rad(limit)+1e-7){b.quaternion.copy(before);say('已到这个关节的精调角度边界。')}
  }
  host.updateMatrixWorld(true);hold()
 }
 function finger(n,amount){const m=n.match(/^(thumb|index|middle|ring|pinky)_0[123]_([lr])$/)
  if(!m||!capabilities.calibrated||!capabilities.hand?.[m[2]])return
  for(let i=1;i<=3;i++){const stem=m[1]+'_0'+i,k=stem+'_'+m[2],b=bones[k];if(b)b.quaternion.slerp(amount>0?Q().fromArray(HAND_PRESETS.FIST['preset_'+m[2]][stem]).normalize():rests[k],.25)}
 }
 function hand(n,form){
  const s=side(n);if(!supported||!capabilities.calibrated||!capabilities.hand?.[s])return
  for(const f of digits)for(let i=1;i<=3;i++){const stem=f+'_0'+i,k=stem+'_'+s,b=bones[k];if(!b)continue
   const p=form==='张开'?HAND_PRESETS.OPEN:form==='握拳'||form==='食指指向'&&f!=='index'||form==='双指V'&&!['index','middle'].includes(f)?HAND_PRESETS.FIST:form==='食指指向'||form==='双指V'?HAND_PRESETS.CHOP:null
   if(p)b.quaternion.fromArray(p['preset_'+s][stem]).normalize();else b.quaternion.copy(rests[k])
  }
  if(form==='双指V'){
   host.updateMatrixWorld(true)
   const index=bones['index_01_'+s],middle=bones['middle_01_'+s]
   if(index&&middle){
    const across=wp(index).sub(wp(middle)).normalize()
    for(const [f,b,sign] of [['index',index,1],['middle',middle,-1]]){
     const child=bones[f+'_02_'+s];if(!child)continue
     const axis=wp(child).sub(wp(b)).normalize(),out=planar(across.clone(),axis).normalize()
     turn(b,axis.clone(),axis.clone().addScaledVector(out,sign*.42))
    }
   }
  }
 }
 function state(){return {supportVersion:2,q:{...Object.fromEntries([...extra].map(b=>[b.name,b.quaternion.toArray()])),...Object.fromEntries(Object.entries(bones).map(([k,b])=>[k,b.quaternion.toArray()]))},position:host.position.toArray(),rotation:host.quaternion.toArray(),...(restPelvis?{pelvisOffset:bones.pelvis.position.clone().sub(restPelvis).toArray()}:{}),locks:structuredClone(locks),poles:structuredClone(poles)}}
 function restore(s){
  if(!record(s.q)||!vec(s.position,3)||!quat(s.rotation)||s.pelvisOffset!==undefined&&!vec(s.pelvisOffset,3)||!record(s.locks)||!record(s.poles))throw Error('骨骼场景数据无效')
  const edits=new Map()
  for(const [n,q] of Object.entries(s.q)){
   const b=Object.hasOwn(bones,n)?bones[n]:sourceBones.get(n)
   if(!b||!quat(q)||edits.has(b))throw Error('无法恢复骨骼：'+n)
   edits.set(b,q)
  }
  if(supported&&Object.values(bones).some(b=>!edits.has(b)))throw Error('场景缺少已映射的骨骼姿态')
  if(s.supportVersion!==undefined&&s.supportVersion!==2)throw Error('不支持的场景锁点版本')
  for(const [n,l] of Object.entries(s.locks))if(!l||!canLock(n,l.kind)||!vec(l.p,3)||!quat(l.q))throw Error('场景锁点无效：'+n)
  for(const [n,p] of Object.entries(s.poles))if(!endPattern.test(n)||!bones[n]||!vec(p,3))throw Error('场景肘膝导向无效：'+n)
  for(const [b,q] of sourceRest)b.quaternion.copy(q)
  extra=new Set()
  for(const [b,q] of edits){readRotation(b.quaternion,q);if(!bodyKeys.has(b)&&sourceRest.get(b).angleTo(b.quaternion)>1e-6)extra.add(b)}
  if(restPelvis)bones.pelvis.position.copy(restPelvis).add(V().fromArray(s.pelvisOffset||[0,0,0]))
  host.position.fromArray(s.position);readRotation(host.quaternion,s.rotation)
  locks=structuredClone(s.locks);poles=structuredClone(s.poles);host.updateMatrixWorld(true)
  // v1 stored proxy anchors at the ankle/ball instead of on the sole. Preserve the
  // existing posed surface and the previous reach residual when upgrading that anchor.
  if(s.supportVersion===undefined)for(const [n,l] of Object.entries(locks)){
   if(!n.startsWith('foot_'))continue
   const old=l.kind==='forefoot'?wp(bones[n.replace('foot','ball')]):wp(bones[n]).add(V(0,-.055,-.035).applyQuaternion(wq(bones[n])))
   l.p=V().fromArray(l.p).add(contact(n,l.kind)).sub(old).toArray()
  }
 }
 function preset(type){
  const entry=POSE_PRESET_BY_ID.get(type)
  const design=entry?.pose
  if(entry&&!design)type=entry.name
  if(!supported||type!=='自然站立'&&!capabilities.calibrated)return
  if(!design&&!['自然站立','坐姿','迈步','扶腰'].includes(type))throw Error('未知的姿势预设')
  if(design&&(!capabilities.hand?.l||!capabilities.hand?.r)&&design.hands)throw Error('模型缺少需要的手指绑定')
  for(const [b,q] of sourceRest)b.quaternion.copy(q)
  if(restPelvis)bones.pelvis.position.copy(restPelvis);extra.clear();locks={};poles={};host.position.set(0,0,0);host.quaternion.identity()
  host.updateMatrixWorld(true)
  if(design){
   const refs={}
   for(const s of ['l','r']){
    const pairs=[['thigh','calf'],['calf','foot'],['upperarm','lowerarm'],['lowerarm','hand'],['hand','middle_01']]
    for(const [a,b] of pairs){const n=a+'_'+s,c=b+'_'+s;if(bones[n]&&bones[c])refs[n]={d:wp(bones[c]).sub(wp(bones[n])).normalize(),q:wq(bones[n])}}
    if(bones['foot_'+s])refs['foot_'+s]={q:wq(bones['foot_'+s])}
   }
   const e=v=>new T.Euler(...v.map(rad),'XYZ')
   const aim=(n,v)=>{if(v&&refs[n]?.d)setWorldQ(bones[n],Q().setFromUnitVectors(refs[n].d,V().fromArray(v).normalize()).multiply(refs[n].q))}
   if(design.root)host.quaternion.setFromEuler(e(design.root))
   for(const [n,v] of Object.entries(design.trunk||{}))bones[n]?.quaternion.multiply(Q().setFromEuler(e(v))).normalize()
   host.updateMatrixWorld(true)
   for(const [i,s] of ['l','r'].entries()){
    const l=design[s],a=design['a'+s]
    if(l){aim('thigh_'+s,l[0]);aim('calf_'+s,l[1]);if(bones['foot_'+s])setWorldQ(bones['foot_'+s],Q().setFromEuler(e(l[2])).multiply(refs['foot_'+s].q))}
    if(a){aim('upperarm_'+s,a[0]);aim('lowerarm_'+s,a[1]);aim('hand_'+s,a[2])}
    if(design.hands?.[i])hand('hand_'+s,design.hands[i])
   }
   // Ground the posed skin, not bone centers or the bounding box in bind pose.
   const ground=()=>{
    let min=Infinity
    host.updateMatrixWorld(true);const v=V()
    host.traverse(m=>{if(!m.isSkinnedMesh)return;m.skeleton.update();for(let i=0;i<m.geometry.attributes.position.count;i++)min=Math.min(min,m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld).y)})
    if(!Number.isFinite(min))throw Error('找不到可摆姿的人体蒙皮')
    host.position.y+=(design.airborne||0)-min;host.updateMatrixWorld(true)
   }
   ground()
   if(design.plant){
    for(const s of design.plant){place('foot_'+s,0);host.updateMatrixWorld(true)}
    ground()
   }
   return
  }
  const set=(n,x=0,y=0,z=0)=>bones[n]?.rotation.set(rad(x),rad(y),rad(z))
  if(type==='坐姿'){set('thigh_l',-78);set('thigh_r',-78);set('calf_l',88);set('calf_r',88)}
  if(type==='迈步'){set('thigh_l',-26);set('thigh_r',22);set('calf_l',15);set('upperarm_r',-16)}
  if(type==='扶腰'){host.updateMatrixWorld(true);solve('hand_r',wp(bones.pelvis).add(V(-.16,.10,.06)),wp(bones.upperarm_r).add(V(-.55,-.2,-.15)))}
  host.updateMatrixWorld(true)
  if(type!=='自然站立')host.position.y-=Math.min(...['foot_l','foot_r'].map(n=>contact(n,'sole').y))
 }
 function mirror(n,whole){
  if(!supported||!capabilities.calibrated||!whole&&(!capabilities.hand?.l||!capabilities.hand?.r))return
  const initial=state()
  for(const [k,q] of Object.entries(initial.q)){
   if(/^(thumb|index|middle|ring|pinky)_/.test(k)&&(!capabilities.hand?.l||!capabilities.hand?.r))continue
   if(!whole&&(!k.endsWith('_'+side(n))||!/^(hand|thumb|index|middle|ring|pinky)_/.test(k)))continue
   bones[flip(k)]?.quaternion.fromArray(flipQ(q)).normalize()
  }
  if(whole){
   host.position.x*=-1;host.quaternion.fromArray(flipQ(initial.rotation))
   if(restPelvis)bones.pelvis.position.x=restPelvis.x-initial.pelvisOffset[0]
   locks=Object.fromEntries(Object.entries(locks).map(([k,l])=>[flip(k),{kind:l.kind,p:flipP(l.p),q:flipQ(l.q)}]))
   poles=Object.fromEntries(Object.entries(poles).map(([k,p])=>[flip(k),flipP(p)]))
  }
  host.updateMatrixWorld(true)
 }
 // Synchronous, read-only trial: restore the exact bone and guide values even
 // on a WebGL or measurement failure. Do not normalize unaffected rotations.
 function trial(run){
  const snap=[...sourceRest.keys()].map(b=>[b,b.quaternion.clone()])
  const pos=host.position.clone(),q=host.quaternion.clone(),hip=bones.pelvis?.position.clone()
  const backup={extra:new Set(extra),locks,poles,say}
  try{say=()=>{};locks=structuredClone(locks);poles=structuredClone(poles);return run()}
  finally{
   for(const [b,rotation] of snap)b.quaternion.copy(rotation)
   if(hip)bones.pelvis.position.copy(hip)
   host.position.copy(pos);host.quaternion.copy(q)
   ;({extra,locks,poles,say}=backup)
   host.updateMatrixWorld(true)
  }
 }
 function installArm(s,keys,rotations){
  if(!supported||!capabilities.calibrated||!['l','r'].includes(s)||locks['hand_'+s]||
     keys.length!==19||new Set(keys).size!==19||keys.some(n=>!bones[n]||!n.endsWith('_'+s)||
     !/^(clavicle|upperarm|lowerarm|hand|thumb_|index_|middle_|ring_|pinky_)/.test(n)||!quat(rotations[n])))
   throw Error('手臂或锁定状态已变。')
  for(const n of keys)bones[n].quaternion.fromArray(rotations[n])
  delete poles['hand_'+s]
  host.updateMatrixWorld(true)
 }
 return {move,rotate,solve,hold,limbAudit,lock,place,contact,hand,finger,preset,mirror,state,restore,trial,installArm}
}
