import {skinComponent} from './skin-attributes.mjs'
// Humanoid semantic binding for the offline editor. No renaming, reparenting, skinning or file edits.
import {Quaternion, Vector3} from './three.module.mjs'

const parent={pelvis:null,spine_01:'pelvis',spine_02:'spine_01',spine_03:'spine_02',neck_01:'spine_03',head:'neck_01'}
const core=new Set(['pelvis','spine_01','head'])
const vrm0=new Map(),vrm1=new Map(),alias=new Map(),fingerNames=['thumb','index','middle','ring','pinky']
const toKey=s=>s.toLowerCase().replace(/^mixamorig\d*:?/,'')
function names(key,vrm,mixamo){
 for(const t of [vrm0,vrm1])t.set(vrm,key)
 for(const n of [key,vrm,mixamo].filter(Boolean))alias.set(toKey(n),key)
}
for(const [key,vrm,mix] of [['pelvis','hips','hips'],['spine_01','spine','spine'],['spine_02','chest','spine1'],['spine_03','upperChest','spine2'],['neck_01','neck','neck'],['head','head','head']])names(key,vrm,mix)
for(const [side,word] of [['l','left'],['r','right']]){
 for(const [stem,p,v,m] of [['clavicle','spine_03','Shoulder','Shoulder'],['upperarm','clavicle','UpperArm','Arm'],['lowerarm','upperarm','LowerArm','ForeArm'],['hand','lowerarm','Hand','Hand'],['thigh','pelvis','UpperLeg','UpLeg'],['calf','thigh','LowerLeg','Leg'],['foot','calf','Foot','Foot'],['ball','foot','Toes','ToeBase']]){
  const k=stem+'_'+side;parent[k]=p==='spine_03'||p==='pelvis'?p:p+'_'+side
  if(!['clavicle','ball'].includes(stem))core.add(k)
  names(k,word+v,word+m)
 }
 for(const f of fingerNames)for(let i=0;i<3;i++){
  const vn=f==='pinky'?'Little':f[0].toUpperCase()+f.slice(1),mn=f[0].toUpperCase()+f.slice(1)
  const key=f+'_0'+(i+1)+'_'+side,seg=['Proximal','Intermediate','Distal'][i]
  parent[key]=i?f+'_0'+i+'_'+side:'hand_'+side
  const name0=word+vn+seg, name1=word+vn+(f==='thumb'?['Metacarpal','Proximal','Distal'][i]:seg)
  vrm0.set(name0,key);vrm1.set(name1,key)
  for(const n of [key,word+'Hand'+mn+(i+1),...(f==='thumb'?[]:[name1])])alias.set(toKey(n),key)
 }
}
const roles=Object.keys(parent)
const restDirections={"spine_01":[0,0.8753,-0.4836],"spine_02":[0,0.9844,0.1759],"spine_03":[0,0.9979,0.0643],"thigh_l":[0.9923,-0.1239,0.0077],"calf_l":[0.0665,-0.9939,0.0885],"clavicle_l":[0.0946,0.9855,0.1408],"foot_l":[0.1038,-0.9897,-0.0988],"neck_01":[0,0.9989,0.0472],"upperarm_l":[0.9744,-0.2103,-0.0792],"ball_l":[0.0338,-0.471,0.8815],"head":[0,0.9323,0.3616],"lowerarm_l":[0.6713,-0.741,-0.014],"hand_l":[0.5053,-0.4969,0.7055],"index_01_l":[0.2647,-0.351,0.8982],"index_02_l":[0.1329,-0.5567,0.82],"index_03_l":[-0.0239,-0.687,0.7263],"middle_01_l":[0.4362,-0.4743,0.7647],"middle_02_l":[0.2153,-0.7486,0.6271],"middle_03_l":[0.0904,-0.7633,0.6397],"pinky_01_l":[0.5626,-0.6955,0.4468],"pinky_02_l":[0.2934,-0.878,0.3783],"pinky_03_l":[0.1008,-0.917,0.3859],"ring_01_l":[0.5287,-0.5755,0.6239],"ring_02_l":[0.3179,-0.8083,0.4956],"ring_03_l":[0.1666,-0.8315,0.53],"thumb_01_l":[0.0525,-0.1252,0.9907],"thumb_02_l":[-0.6985,-0.2626,0.6657],"thumb_03_l":[-0.3427,-0.3574,0.8688]}
function skinLike(d){
 const names=new Set((d.nodes??[]).filter(n=>typeof n.name==='string').map(n=>alias.get(toKey(n.name))))
 return names.has('pelvis')&&names.has('spine_01')&&['head','thigh_l','upperarm_r'].some(k=>names.has(k))
}
function semanticRoles(d) {
 const zero=d.extensions?.VRM,one=d.extensions?.VRMC_vrm
 if(!zero&&!one)return null
 const result=new Map(), slots=new Set()
 const fail=()=>{throw Error('VRM 人形声明重复、节点索引错误或缺少 humanBones；未按名字猜测')}
 if(zero&&one)fail()
 const raw=(one||zero)?.humanoid?.humanBones
 if(one&&(!raw||Array.isArray(raw)||typeof raw!=='object')||zero&&!Array.isArray(raw))fail()
 const pairs=one?Object.entries(raw).map(([k,v])=>[k,v?.node]):raw.map(x=>[x?.bone,x?.node])
 for(const [name,id] of pairs){
  const role=(one?vrm1:vrm0).get(name);if(!role)continue
  if(!Number.isInteger(id)||!d.nodes?.[id]||slots.has(role)||result.has(id))fail()
  slots.add(role);result.set(id,role)
 }
 return {result,tag:one?'VRM 1.0':'VRM 0.x'}
}
function calibratedBone(k,b,p){
 const right=k.endsWith('_r'),dir=restDirections[right?k.slice(0,-1)+'l':k]
 if(b.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion())>.01||b.quaternion.angleTo(new Quaternion())>.01)return false
 if(!dir)return k==='pelvis'
 if(!p||b.parent!==p)return false
 const v=b.position.clone().normalize()
 return v.dot(new Vector3(right?-dir[0]:dir[0],dir[1],dir[2]))>.999
}
function missingText(items){
 return items.length?'缺少或没有有效蒙皮影响的关节：'+items.join('、')+'。':''
}
export function mapHumanoid(gltf,intake=null){
 const d=intake?.document??gltf.parser.json,sc=gltf.scene,assoc=gltf.parser.associations
 const capabilities={calibrated:false,hand:{l:false,r:false}},empty=()=>Object.create(null)
 const reject=(kind,detail,missing=[])=>({bones:empty(),supported:false,kind:'仅构图 · '+kind,detail,missing,capabilities})
 if(intake?.error)return reject('无有效蒙皮',intake.error+'；仅显示网格，原文件未改动。')
 const all=new Set(),influenced=new Set(),skeletons=[]
 sc.updateMatrixWorld(true)
 sc.traverse(x=>{if(x.isSkinnedMesh&&x.skeleton){skeletons.push(x);for(const b of x.skeleton.bones)all.add(b)}})
 if(!skeletons.length)return (intake?.declared||skinLike(d)||d.extensions?.VRM||d.extensions?.VRMC_vrm)
  ?reject('无有效蒙皮','发现骨架或人形节点，但场景中没有有权重的网格。')
  :reject('静态网格','没有蒙皮骨架；可以转动视角、构图或导出模型图。')
 if(intake){
  for(const b of all)if(intake.influenced.has(assoc.get(b)?.nodes))influenced.add(b)
 }else{
  for(const mesh of skeletons){
   const j=mesh.geometry.getAttribute('skinIndex'),w=mesh.geometry.getAttribute('skinWeight')
   if(!j||!w)return reject('无有效蒙皮','网格没有实际的顶点权重。')
   for(let i=0;i<w.count;i++)for(let c=0;c<4;c++)if(skinComponent(w,i,c)>1e-6)influenced.add(mesh.skeleton.bones[skinComponent(j,i,c)])
  }
 }
 // Rotating a node also affects weighted descendants, even when the node itself has zero direct vertices.
 const effective=new Set()
 for(let b of influenced)while(b&&!effective.has(b)){effective.add(b);b=b.parent}
 let semantic
 try{semantic=semanticRoles(d)}catch(e){return reject('骨架尚未映射',e.message)}
 const bones=empty(),reverse=new Map(),conflict=new Set(),aliases=new Set()
 for(const b of all){
  const id=assoc.get(b)?.nodes,name=d.nodes?.[id]?.name??''
  const k=semantic?semantic.result.get(id):typeof name==='string'?alias.get(toKey(name)):null
  if(!k)continue
  if(bones[k]&&bones[k]!==b){conflict.add(k);continue}
  if(effective.has(b)){bones[k]=b;reverse.set(b,k);if(toKey(name)!==k)aliases.add(k)}
 }
 const missing=roles.filter(k=>!bones[k]),absent=missing.filter(k=>core.has(k))
 const decl=semantic?.tag??(aliases.size?'确定性人形别名':'T8 规范骨名')
 if(conflict.size)return reject('骨架尚未映射','不唯一的关节：'+[...conflict].join('、')+'；未任选其中一根。',missing)
 if(absent.length)return reject('骨架尚未映射',decl+'；缺少核心关节：'+absent.join('、')+'。'+missingText(missing.filter(k=>!core.has(k))),missing)
 // Check nearest semantic ancestors. Unmapped twist/helper nodes are fine; crossed limbs are not.
 for(const k of roles){
  const b=bones[k];if(!b)continue
  let wanted=parent[k];while(wanted&&!bones[wanted])wanted=parent[wanted]
  let found=b.parent;while(found&&!reverse.has(found))found=found.parent
  if((reverse.get(found)??null)!==(wanted??null))return reject('骨架尚未映射','关节层级不匹配：'+k+'；保留原模型，不重挂骨。',missing)
  const pos=b.getWorldPosition(new Vector3()),s=b.getWorldScale(new Vector3())
  if(![pos.x,pos.y,pos.z,s.x,s.y,s.z].every(Number.isFinite)||Math.min(s.x,s.y,s.z)<=0||Math.max(s.x,s.y,s.z)/Math.min(s.x,s.y,s.z)>1.001)
   return reject('骨架尚未映射','关节带不可安全求解的非均匀缩放或变换：'+k,missing)
  if(found&&core.has(k)&&pos.distanceToSquared(found.getWorldPosition(new Vector3()))<1e-14)
   return reject('骨架尚未映射','核心骨段长度为零：'+k,missing)
 }
 const isFinger=k=>/^(thumb|index|middle|ring|pinky)_/.test(k)
 // A declared skin.skeleton is not itself a "hips" semantic. Expose the distinct
 // structural control only when an actual effective joint is an ancestor of hips.
 const rootIds=new Set((d.skins??[]).map(s=>s.skeleton).filter(Number.isInteger))
 const rootCandidates=[]
 for(let p=bones.pelvis.parent;p;p=p.parent){
  if(rootIds.has(assoc.get(p)?.nodes)&&all.has(p)&&effective.has(p)&&!reverse.has(p))rootCandidates.push(p)
 }
 if(rootCandidates.length===1)bones.Root=rootCandidates[0]
 capabilities.calibrated=roles.filter(k=>!isFinger(k)).every(k=>bones[k]&&calibratedBone(k,bones[k],bones[parent[k]]))
 for(const side of ['l','r'])capabilities.hand[side]=capabilities.calibrated&&roles.filter(k=>isFinger(k)&&k.endsWith(side)).every(k=>bones[k]&&calibratedBone(k,bones[k],bones[parent[k]]))
 const kind='可摆姿 · '+(!intake?'内置人体':semantic?semantic.tag+' 人形':aliases.size?'别名人形骨架':'兼容人形骨架')
 const detail=decl+'；已映射 '+Object.keys(bones).length+' 个有蒙皮影响的关节。'+missingText(missing)
  +(!capabilities.calibrated?'绑定轴与内置人偶不同；可手动摆姿，不套用内置局部旋转预设。':'')
  +(['l','r'].filter(s=>!capabilities.hand[s]).map(s=>(s==='l'?'左':'右')+'手未验证完整的校准指链，未启用手势预设。').join(''))
 return {bones,supported:true,kind,detail,capabilities,missing}
}
