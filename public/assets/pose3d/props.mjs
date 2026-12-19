import * as T from './three.module.mjs'
import { skinComponent } from './skin-attributes.mjs'

const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const wp=b=>b.getWorldPosition(V())
const Q=()=>new T.Quaternion()
export const SUPPORT_POSES=Object.freeze([
 {id:'chair-upright',name:'端坐 · 双脚落地',kind:'chair',contacts:['seat','foot_l','foot_r'],twists:[]},
 {id:'chair-forward',name:'前倾坐 · 双脚落地',kind:'chair',contacts:['seat','foot_l','foot_r'],twists:[['spine_01','x',11],['spine_02','x',9],['head','x',-11]]},
 {id:'chair-left',name:'左手搭扶手 · 侧身坐',kind:'chair',contacts:['seat','foot_l','foot_r','hand_l'],twists:[['spine_02','z',-9],['spine_03','y',11],['head','y',-12]]},
 {id:'chair-right',name:'右手搭扶手 · 回头坐',kind:'chair',contacts:['seat','foot_l','foot_r','hand_r'],twists:[['spine_02','z',9],['spine_03','y',-15],['head','y',17]]},
 {id:'chair-brace',name:'双手扶椅 · 准备起身',kind:'chair',contacts:['seat','foot_l','foot_r','hand_l','hand_r'],twists:[['spine_01','x',8],['spine_03','x',4],['head','x',-8]]},
 {id:'rail-stand',name:'站立 · 单手轻扶栏杆',kind:'rail',contacts:['foot_l','foot_r','hand_l'],twists:[['spine_02','z',-5],['head','y',12]]},
])
const poses=new Map(SUPPORT_POSES.map(item=>[item.id,item]))
const contactKeys=new Set(['seat','foot_l','foot_r','hand_l','hand_r'])
export const CONTACT_TOLERANCE=.014
export const PENETRATION_TOLERANCE=.008

export function defaultProp(kind) {
 if(kind==='none')return null
 if(kind==='chair')return {v:1,kind,x:0,z:-.135,height:.46,railHeight:.205,side:'l',contacts:[]}
 if(kind==='rail')return {v:1,kind,x:.44,z:.25,height:.46,railHeight:1.04,side:'l',contacts:[]}
 throw Error('未知的支撑道具。')
}
export function readSupport(value) {
 if(value===undefined||value===null)return null
 const finite=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max
 if(!value||value.v!==1||!['chair','rail'].includes(value.kind)||!finite(value.x,-2,2)||!finite(value.z,-2,2)||
    !finite(value.height,.31,.66)||!finite(value.railHeight,value.kind==='chair'?.14:.6,value.kind==='chair'?.32:1.35)||
    !['l','r'].includes(value.side)||!Array.isArray(value.contacts)||new Set(value.contacts).size!==value.contacts.length||
    value.contacts.some(x=>!contactKeys.has(x)||(value.kind==='rail'&&(x==='seat'||x.startsWith('hand')&&x!==('hand_'+value.side)))))throw Error('支撑道具或接触点参数无效。')
 return {v:1,kind:value.kind,x:value.x,z:value.z,height:value.height,railHeight:value.railHeight,side:value.side,contacts:[...value.contacts]}
}
function box(id,x,y,z,w,h,d){return {id,center:[x,y,z],size:[w,h,d],min:[x-w/2,y-h/2,z-d/2],max:[x+w/2,y+h/2,z+d/2]}}
export function supportBoxes(prop){
 if(!prop)return []
 const {kind,x,z,height,railHeight,side}=prop
 if(kind==='rail'){
  const list=[box('hand_'+side,x,railHeight-.028,z,.07,.056,.62)]
  for(const Dz of [-.275,.275])list.push(box('post',x,(railHeight-.056)/2,z+Dz,.05,railHeight-.056,.052))
  return list
 }
 const top=height+railHeight
 const list=[box('seat',x,height-.027,z,.56,.054,.44),
  box('back',x,height+.152,z-.232,.51,.416,.055)]
 for(const X of [-1,1]){
  for(const Z of [-1,1])list.push(box('leg',x+X*.251,(height-.054)/2,z+Z*.18,.045,height-.054,.045))
  list.push(box(X>0?'hand_l':'hand_r',x+X*.329,top-.026,z+.115,.079,.052,.36))
  list.push(box('arm-post',x+X*.293,height+(railHeight-.076)/2,z-.015,.046,railHeight+.004,.048))
 }
 return list
}
function preparedProbes(host,bones){
 const out={seat:[],foot_l:[],foot_r:[],hand_l:[],hand_r:[],palm_l:[],palm_r:[]}
 const mapped=Object.fromEntries(Object.entries(out).map(([id])=>{
  if(id==='seat')return [id,['pelvis','thigh_l','thigh_r']]
  const side=id.slice(-1)
  if(id.startsWith('foot'))return [id,['foot_'+side,'ball_'+side]]
  if(id.startsWith('palm'))return [id,['hand_'+side]]
  return [id,['hand_'+side,...['thumb','index','middle','ring','pinky'].flatMap(name=>[1,2,3].map(i=>name+'_0'+i+'_'+side))]]
 }))
 host.traverse(mesh=>{
  if(!mesh.isSkinnedMesh)return
  const {skinIndex:ix,skinWeight:wt}=mesh.geometry.attributes
  if(!ix||!wt)return
  const sets=Object.entries(mapped).map(([id,names])=>[id,new Set(names.map(name=>mesh.skeleton.bones.indexOf(bones[name])).filter(i=>i>=0))])
  for(let i=0;i<ix.count;i++){
   for(const [id,set] of sets){
    if(!set.size)continue
    let count=0
    for(let k=0;k<4;k++)if(set.has(skinComponent(ix,i,k)))count+=skinComponent(wt,i,k)
    if(count>=(id==='seat'? .52:.58))out[id].push({mesh,i})
   }
  }
 })
 return out
}
function lowPoint(points,filter){
 const pointsIn=filter?points.filter(filter):points
 if(!pointsIn.length)return null
 const y=pointsIn.reduce((n,p)=>Math.min(n,p.y),Infinity)
 const sample=pointsIn.filter(p=>p.y<=y+.004)
 const center=sample.reduce((a,p)=>a.add(p),V()).multiplyScalar(1/sample.length)
 center.y=y
 return center
}
const inner=(point,box,margin=0)=>point.x>=box.min[0]+margin&&point.x<=box.max[0]-margin&&point.z>=box.min[2]+margin&&point.z<=box.max[2]-margin
function contactMeasurement(id,point,target){
 if(!point)return {id,gap:null,point:null,target,ok:false}
 const gap=point.y-target[1]
 return {id,gap,point:point.toArray(),target,ok:Math.abs(gap)<=CONTACT_TOLERANCE}
}

export function createSupportTools(host,bones,ctrl,{enabled=true}={}){
 const probes=enabled?preparedProbes(host,bones):null
 const bindQ=Object.fromEntries(['foot_l','foot_r','hand_l','hand_r'].map(n=>[n,bones[n]?.getWorldQuaternion(Q())]))
 const palmAxes={}
 for(const s of ['l','r']){
  const hand=bones['hand_'+s],middle=bones['middle_01_'+s],index=bones['index_01_'+s],pinky=bones['pinky_01_'+s]
  if(!hand||!middle||!index||!pinky)continue
  const f=wp(middle).sub(wp(hand)).normalize()
  const a=wp(index).sub(wp(pinky));a.addScaledVector(f,-a.dot(f)).normalize()
  if(a.lengthSq()<.5||f.lengthSq()<.5)continue
  const n=a.clone().cross(f).normalize()
  palmAxes[s]=Q().setFromRotationMatrix(new T.Matrix4().makeBasis(a,f,n))
 }
 const ready=!!probes&&['seat','foot_l','foot_r','hand_l','hand_r','palm_l','palm_r'].every(key=>probes[key].length>=4)&&!!palmAxes.l&&!!palmAxes.r
 function solidPoints(id){
  if(!ready)return []
  host.updateMatrixWorld(true)
  const seen=new Set()
  return probes[id].map(({mesh,i})=>{
   if(!seen.has(mesh)){mesh.skeleton.update();seen.add(mesh)}
   return mesh.getVertexPosition(i,V()).applyMatrix4(mesh.matrixWorld)
  })
 }
 function seatPoints(){
  const pelvis=wp(bones.pelvis)
  return solidPoints('seat').filter(p=>Math.abs(p.x-pelvis.x)<.31&&p.z<pelvis.z+.14&&p.z>pelvis.z-.27&&p.y>pelvis.y-.22)
 }
 function measure(prop){
  if(!prop||!ready)return {available:ready,contacts:[],collision:null}
  const boxes=supportBoxes(prop)
  const contacts=prop.contacts.map(id=>{
   if(id.startsWith('foot')){
    const point=lowPoint(solidPoints(id))
    return contactMeasurement(id,point,[point?.x??0,0,point?.z??0])
   }
   const surface=boxes.find(box=>box.id===id)
   if(!surface)return contactMeasurement(id,null,[0,0,0])
   const pts=(id==='seat'?seatPoints():solidPoints('palm_'+id.slice(-1))).filter(point=>inner(point,surface))
   return contactMeasurement(id,lowPoint(pts),[surface.center[0],surface.max[1],surface.center[2]])
  })
  // Local mesh-vs-solid diagnostic, not swept triangle or full-world collision physics.
  host.updateMatrixWorld(true)
  const detailed={};let maximumDepth=0,minimumGround=Infinity
  const p=V()
  host.traverseVisible(mesh=>{
   if(!mesh.isSkinnedMesh)return
   mesh.skeleton.update()
   for(let i=0;i<mesh.geometry.attributes.position.count;i++){
    mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld)
    minimumGround=Math.min(minimumGround,p.y)
    for(const b of boxes){
     if(!inner(p,b)||p.y<=b.min[1]||p.y>=b.max[1])continue
     const depth=Math.min(p.x-b.min[0],b.max[0]-p.x,p.y-b.min[1],b.max[1]-p.y,p.z-b.min[2],b.max[2]-p.z)
     maximumDepth=Math.max(depth,maximumDepth);detailed[b.id]=Math.max(detailed[b.id]??0,depth)
    }
   }
  })
  const floorPenetration=Math.max(0,-minimumGround)
  return {available:true,contacts,collision:{maximumDepth,floorPenetration,bySurface:detailed,
    ok:maximumDepth<=PENETRATION_TOLERANCE&&floorPenetration<=PENETRATION_TOLERANCE}}
 }
 function flatPalm(id){
  const s=id.slice(-1),forward=V(0,0,1),across=V(s==='l'?-1:1,0,0)
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(across,forward,across.clone().cross(forward)))
    .multiply(palmAxes[s].clone().invert()).multiply(bindQ[id])
 }
 function setWorldOrientation(n,q){const bone=bones[n];bone.quaternion.copy(bone.parent.getWorldQuaternion(Q()).invert().multiply(q)).normalize();host.updateMatrixWorld(true)}
 function snapExtremity(id,target,propBox){
  const palm=id.startsWith('hand'),s=id.slice(-1),orientation=palm?flatPalm(id):bindQ[id]
  if(palm)ctrl.hand(id,'张开')
  setWorldOrientation(id,orientation)
  const bend=palm?wp(bones['lowerarm_'+s]).add(V(s==='l'?.26:-.26,-.14,.04)):wp(bones['calf_'+s]).add(V(0,0,.32))
  for(let pass=0;pass<7;pass++){
   const points=solidPoints(palm?'palm_'+s:id)
   const anchor=lowPoint(points)
   if(!anchor)throw Error('无法量测此肢体的皮肤接触。')
   const delta=target.clone().sub(anchor)
   if(delta.length()<.001)break
   ctrl.solve(id,wp(bones[id]).add(delta),bend)
   setWorldOrientation(id,orientation)
  }
  if(palm&&propBox){
   // Palm centres land on the rail. Keep exposed fingers from sinking through its top.
   const supporting=lowPoint(solidPoints(id),point=>inner(point,propBox))
   if(supporting&&supporting.y<propBox.max[1]-.002){
    ctrl.solve(id,wp(bones[id]).add(V(0,propBox.max[1]-supporting.y+.001,0)),bend)
    setWorldOrientation(id,orientation)
   }
  }
 }
 function align(prop,id){
  if(!ready||!prop||!contactKeys.has(id))throw Error('当前模型或道具没有这个可量测的支点。')
  const before=ctrl.state(),boxes=supportBoxes(prop)
  if(id!=='seat'&&before.locks[id])throw Error('此肢体已锁定，解锁后才能贴合道具。')
  try{
   if(id==='seat'){
    const seat=boxes.find(b=>b.id==='seat'),anchor=lowPoint(seatPoints())
    if(!seat||!anchor)throw Error('未找到臀部和座面的真实接触区。')
    ctrl.move('Root',V(seat.center[0],seat.max[1]+.001,seat.center[2]).sub(anchor))
   }else if(id.startsWith('foot')){
    const anchor=lowPoint(solidPoints(id))
    snapExtremity(id,V(anchor.x,.001,anchor.z))
   }else{
    const rail=boxes.find(b=>b.id===id)
    if(!rail)throw Error('所选一侧没有扶手。')
    // Leave less than 4 mm below the palm for naturally curved fingertips.
    snapExtremity(id,V(rail.center[0],rail.max[1]+.0035,rail.center[2]),rail)
   }
   const updated={...prop,contacts:[...new Set([...prop.contacts,id])]}
   const check=measure(updated)
   if(!check.contacts.find(contact=>contact.id===id)?.ok)throw Error('支点超出可达范围或接触不稳，请调整道具位置再试。')
   return updated
  }catch(error){ctrl.restore(before);throw error}
 }
 function preset(id,prop){
  const spec=poses.get(id)
  if(!ready||!spec)throw Error('此人体尚未标定支撑表面。')
  const before=ctrl.state()
  try{
   // A preset explicitly replaces the current pose; the editor retains its undo state.
   ctrl.preset(spec.kind==='chair'?'坐姿':'自然站立')
   let draft={...(prop?.kind===spec.kind?prop:defaultProp(spec.kind)),contacts:[]}
   for(const [bone,axis,degrees] of spec.twists)ctrl.rotate(bone,axis,degrees*(draft.kind==='rail'&&draft.side==='r'&&axis!=='x'?-1:1))
   for(const key of spec.contacts)draft=align(draft,spec.kind==='rail'&&key.startsWith('hand_')?'hand_'+draft.side:key)
   const check=measure(draft)
   if(!check.collision.ok||check.contacts.some(item=>!item.ok))throw Error('预设未能同时贴合所有支点，或模型与道具发生穿插。请调整道具位置再试。')
   return draft
  }catch(error){ctrl.restore(before);throw error}
 }
 return {ready,measure,align,preset}
}
