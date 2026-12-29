import * as T from './three.module.mjs'
import {OrbitControls} from './OrbitControls.mjs'
import {GLTFLoader} from './GLTFLoader.mjs'
import {prepareGLB} from './import.mjs'
import {mapHumanoid} from './mapping.mjs'
import {createArmTransfer} from './arm-transfer.mjs'
import {createPoseControls,validateCamera} from './kinematics.mjs'
import {POSE_PRESETS,POSE_PRESET_BY_ID} from './pose-presets.mjs'
import {fitPoseProjection,poseFrame,POSE_FRAMES} from './frame.mjs'
import {createSupportTools,defaultProp,readSupport,supportBoxes,SUPPORT_POSES} from './props.mjs'
export const poseFrames=POSE_FRAMES
export const supportPresets=SUPPORT_POSES.map(({id,name,kind})=>({id,name,kind}))
export const posePresets=POSE_PRESETS.map(({id,name,group,tags})=>({id,name,group,tags}))
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const wp=b=>b.getWorldPosition(V())
const angles={正面:[0,0],侧面:[90,0],斜侧:[40,8],俯视:[0,65],仰视:[0,-35]}
export const major=['head','spine_03','pelvis','hand_l','hand_r','foot_l','foot_r']
const stems={Root:'整体根',head:'头',neck_01:'颈',spine_01:'腰',spine_02:'脊柱',spine_03:'胸',pelvis:'骨盆',clavicle:'锁骨',upperarm:'肩',lowerarm:'肘',hand:'腕',thigh:'髋',calf:'膝',foot:'踝',ball:'前掌',thumb:'拇指',index:'食指',middle:'中指',ring:'无名指',pinky:'小指'}
export function label(n){const m=n.match(/^(.*)_([lr])$/);if(!m)return stems[n]||n;const f=m[1].match(/^(.*)_0([123])$/);return (m[2]==='l'?'左':'右')+(f?(stems[f[1]]||f[1])+f[2]:stems[m[1]]||m[1])}
const rad=T.MathUtils.degToRad
export function armature(names){
 const req={pelvis:'Root',spine_01:'pelvis',spine_02:'spine_01',spine_03:'spine_02',neck_01:'spine_03',head:'neck_01'}
 for(const s of ['l','r'])for(const [a,b] of [['clavicle','spine_03'],['upperarm','clavicle'],['lowerarm','upperarm'],['hand','lowerarm'],['thigh','pelvis'],['calf','thigh'],['foot','calf'],['ball','foot']])req[a+'_'+s]=b.endsWith('03')||b==='pelvis'?b:b+'_'+s
 return Object.entries(req).every(([b,p])=>names[b]?.parent?.name===p)
}
export async function createRig(canvas,notify){
 const rend=new T.WebGLRenderer({canvas,antialias:true,alpha:false,preserveDrawingBuffer:true})
 rend.setPixelRatio(Math.min(window.devicePixelRatio||1,1.5));rend.outputColorSpace=T.SRGBColorSpace
 const scene=new T.Scene(); scene.background=new T.Color('#edf0ee')
 const cam=new T.PerspectiveCamera(32,1,.02,60),orbit=new OrbitControls(cam,canvas);orbit.enableDamping=false;orbit.minDistance=.45;orbit.maxDistance=14
 scene.add(new T.HemisphereLight(0xffffff,0xadb3c6,1.9))
 const sun=new T.DirectionalLight(0xffffff,2);sun.position.set(3,5,4);scene.add(sun)
 const grid=new T.GridHelper(6,30,0x989f99,0xd5d9d6);scene.add(grid)
 const helpers=new T.Group();scene.add(helpers)
 const markerGeo=new T.SphereGeometry(.025,14,12),marks=new Map(), matList=[]
 let host,meshRoot,bones={},controls,selected='hand_r',mode='pose',stage=0,shot,dead=false,gest=null,source='builtin',supported=false,kind=''
 let frame=0,edit=true,xray=false,exposed=false,modelSha='';const lastWarning={text:''}
 const modelMaterial=new T.MeshStandardMaterial({color:0xd4d9d7,roughness:.9,side:T.DoubleSide})
 const pad=new T.Mesh(new T.BoxGeometry(.64,1,.5),new T.MeshStandardMaterial({color:0xb1bab4}));scene.add(pad)
 const furniture=new T.Group(),propMesh=new T.BoxGeometry(1,1,1),propMaterial=new T.MeshStandardMaterial({color:0xaabbb5,roughness:.86})
 scene.add(furniture)
 let support=null,supportTools,canBorrow=false,armTransfer=null,armReceipt=null
 function applySupport(next){
  furniture.clear();support=next
  for(const box of supportBoxes(support)){
   const mesh=new T.Mesh(propMesh,propMaterial);mesh.position.fromArray(box.center);mesh.scale.fromArray(box.size);furniture.add(mesh)
  }
  furniture.visible=Boolean(support);draw()
 }
 function supportSet(input){
  const next=typeof input==='string'?defaultProp(input):readSupport({...support,...input})
  applySupport(next);framed(cam.position.clone().sub(orbit.target))
 }
 function supportPose(id){
  up();applySupport(supportTools.preset(id,support));framed(cam.position.clone().sub(orbit.target));shot=camera();updatedSkin()
 }
 function supportSnap(id){up();applySupport(supportTools.align(support,id));updatedSkin()}
 function inspectSide(id){
  if(!/^(hand|foot)_[lr]$/.test(id)||!bones[id])throw Error('该关节未绑定。')
  const previous=camera()
  const center=bones[id].getWorldPosition(V())
  const eye=center.clone().add(V(id.endsWith('_l')?.94:-.94,.08,.04))
  setRigCamera({p:eye.toArray(),t:center.toArray(),zoom:1})
  // A temporary viewport only: never adopt this camera as the output shot.
  return ()=>setRigCamera(previous)
 }
 function supportAudit(){return supportTools.measure(support)}
 function stageSet(h){stage=Math.max(0,Math.min(.6,+h||0));pad.visible=stage>.001;pad.scale.y=Math.max(.001,stage);pad.position.set(-.25,stage/2,.14);draw()}
 function say(s){if(lastWarning.text!==s){lastWarning.text=s;notify('status',s)}}
 const surfaceRay=new T.Raycaster()
 function draw(){if(dead||frame)return; frame=requestAnimationFrame(()=>{frame=0;if(dead)return;host?.updateMatrixWorld(true);marks.forEach((m,n)=>{
  const sameSide=n.slice(-1)===selected.slice(-1),stem=n.slice(0,-2)
  m.visible=edit&&mode==='pose'&&supported&&(major.includes(n)||n===selected||exposed&&sameSide&&(selected.startsWith('hand')?['lowerarm','upperarm'].includes(stem):selected.startsWith('foot')?['calf','ball'].includes(stem):false))
  if(!m.visible)return
  const joint=wp(bones[n]),dir=joint.clone().sub(cam.position).normalize();surfaceRay.set(cam.position,dir)
  const first=surfaceRay.intersectObject(meshRoot,true)[0]
  const occluded=first&&joint.distanceTo(cam.position)-first.distance>.19;if(occluded&&!(xray&&n===selected)){m.visible=false;return}m.material.depthTest=!(xray&&n===selected);m.renderOrder=xray&&n===selected?3:0
  m.position.copy(!occluded&&first&&first.distance<joint.distanceTo(cam.position)?first.point:joint).addScaledVector(dir,-.012)
  m.scale.setScalar(n===selected?1.3:1);m.material.color.set(n===selected?0xf38544:n.endsWith('_r')?0x298fbc:0x168771)
 });rend.render(scene,cam)})}
 function resize(){const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;rend.setSize(r.width,r.height,false);cam.aspect=r.width/r.height;cam.updateProjectionMatrix();draw()}
 const observer=new ResizeObserver(resize);observer.observe(canvas);orbit.addEventListener('change',draw)
 function camera(){return {p:cam.position.toArray(),t:orbit.target.toArray(),zoom:cam.zoom}}
 function setRigCamera(c){cam.position.fromArray(c.p);orbit.target.fromArray(c.t);cam.zoom=c.zoom||1;cam.updateProjectionMatrix();orbit.update();draw()}
 function framed(dir){
  const bounds=new T.Box3(),v=V()
  host?.updateMatrixWorld(true);meshRoot?.traverse(m=>{if(!m.isMesh)return;m.skeleton?.update();for(let i=0;i<m.geometry.attributes.position.count;i++)bounds.expandByPoint(m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld))})
  if(stage>.001&&pad)bounds.expandByObject(pad)
  if(support)bounds.expandByObject(furniture)
  const t=bounds.isEmpty()?V(0,.88,0):bounds.getCenter(V())
  const radius=bounds.isEmpty()?.88:bounds.getSize(V()).length()/2
  const fov=Math.atan(Math.tan(rad(cam.fov/2))*Math.min(.8,cam.aspect||.8))
  const dist=Math.max(2.2,radius*1.09/Math.sin(fov))
  setRigCamera({p:t.clone().add(dir.normalize().multiplyScalar(dist)).toArray(),t:t.toArray(),zoom:1})
 }
 function view(name){const [az,el]=angles[name]||angles.正面;framed(V(Math.sin(rad(az))*Math.cos(rad(el)),Math.sin(rad(el)),Math.cos(rad(az))*Math.cos(rad(el))))}
 function release(root){const geometries=new Set(),materials=new Set(),textures=new Set(),skels=new Set();root?.traverse(x=>{if(x.geometry)geometries.add(x.geometry);if(x.skeleton)skels.add(x.skeleton);for(const m of [].concat(x.material||[]))if(m!==modelMaterial){materials.add(m);for(const t of Object.values(m))if(t?.isTexture)textures.add(t)}});for(const x of [...geometries,...materials,...textures,...skels])x.dispose();root?.removeFromParent()}
 const loader=new GLTFLoader(new T.LoadingManager().setURLModifier(url=>{if(!url.startsWith('blob:')&&!url.startsWith('data:'))throw Error('模型外部资源已阻止');return url}))
 async function load(asset=null,identity='builtin',saved=null,expectedSha=null,requiredJoint=null){
  let data,intake=null,bytes=asset
  if(!asset){const r=await fetch(new URL('./default-human.json',import.meta.url));if(!r.ok)throw Error('主档案中的人偶缺失，请重新完整解压');bytes=await r.arrayBuffer()}
  const digest=globalThis.crypto?.subtle?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join(''):''
  if(expectedSha!==null&&expectedSha!==digest)throw Error('模型指纹不符，未更改当前场景。')
  const restoredSupport=saved?sceneOptions(saved,identity):null
  if(asset){intake=prepareGLB(asset);data=intake.data}else data=new TextDecoder().decode(bytes)
  const gltf=await loader.parseAsync(data,'');if(dead){release(gltf.scene);throw Error('编辑器已关闭')}
  const object=gltf.scene;object.updateMatrixWorld(true);const box=new T.Box3().setFromObject(object,true),size=box.getSize(V()),center=box.getCenter(V()),longest=Math.max(size.x,size.y,size.z)
  if(!Number.isFinite(longest)||longest<=1e-5){release(object);throw Error('模型没有有效可见几何体')}
  const {bones:bmap,supported:valid,kind:kindText,detail,capabilities}=mapHumanoid(gltf,intake)
  object.traverse(x=>{
   if(x.isMesh&&!x.geometry.attributes.normal)x.geometry.computeVertexNormals()
   if(!asset&&x.isMesh){for(const m of [].concat(x.material||[]))m.dispose();x.material=modelMaterial}
  })
  // Build the entire candidate, including foot support locators, before retiring the previous scene.
  const nextHost=new T.Group(),scale=1.76/longest;let nextControls,nextSupport
  try{
   object.scale.multiplyScalar(scale);object.position.add(V(-center.x,-box.min.y,-center.z).multiplyScalar(scale));nextHost.add(object);nextHost.updateMatrixWorld(true)
   nextControls=createPoseControls(nextHost,bmap,{supported:valid,capabilities,say})
   nextSupport=createSupportTools(nextHost,bmap,nextControls,{enabled:!asset&&valid&&capabilities.calibrated})
   if(requiredJoint!==null&&(!valid||!Object.hasOwn(bmap,requiredJoint)))throw Error('工程所用关节不在此模型骨架上。')
   if(saved)nextControls.restore(saved)
  }
  catch(error){release(nextHost);throw error}
  release(host);marks.clear();helpers.clear();matList.splice(0).forEach(m=>m.dispose())
  host=nextHost;meshRoot=object;scene.add(host);bones=bmap;source=identity;supported=valid;kind=kindText;controls=nextControls;modelSha=digest
  for(const n of Object.keys(bones)){if(valid){const m=new T.MeshBasicMaterial({color:0x168771,depthTest:true});matList.push(m);const dot=new T.Mesh(markerGeo,m);dot.userData.bone=n;helpers.add(dot);marks.set(n,dot)}}
  canBorrow=!asset&&identity==='builtin'&&valid&&capabilities.calibrated
  armTransfer=armReceipt=null
  supportTools=nextSupport;applySupport(restoredSupport);stageSet(saved?.stage??0)
  selected='hand_r';exposed=false;xray=false;setMode(valid?'pose':'camera')
  if(saved){shot=structuredClone(saved.shot);setRigCamera(saved.camera)}else{view('正面');shot=camera()}
  updatedSkin();return {kind,supported,bones:Object.keys(bones),detail,capabilities:{...capabilities,support:nextSupport.ready}}
 }
 function select(n){if(!bones[n])return;exposed=true;selected=n;notify('select',n);draw()}
 function setMode(m){up();mode=m;orbit.enabled=mode==='camera'||!supported;cursor();draw()}
 // Pointer, keyboard, numeric controls and saved scenes all use the same kinematics.
 function updatedSkin(){meshRoot?.traverse(o=>{if(o.isSkinnedMesh){o.boundingSphere=null;o.boundingBox=null}});draw()}
 const action=method=>(...args)=>{controls?.[method](...args);updatedSkin()}
 const move=action('move'), rotate=action('rotate'), hand=action('hand'), finger=action('finger'), mirror=action('mirror'), lock=action('lock')
 function preset(id){const design=POSE_PRESET_BY_ID.get(id)?.pose;if(source!=='builtin'&&design)throw Error('这组预设适用于内置人体');up();controls?.preset(id);if(support?.contacts.length)applySupport({...support,contacts:[]});if(design)framed(cam.position.clone().sub(orbit.target));updatedSkin()}
 function place(n,toStage){controls?.place(n,toStage?stage:0,toStage?pad.position.x:undefined,toStage?pad.position.z:undefined);updatedSkin()}
 function pose(){return {v:1,source,...controls.state(),stage,shot:structuredClone(shot),camera:camera(),...(support?{support:structuredClone(support)}:{})}}
 function sceneOptions(s,identity){
  if(!s||s.v!==1||s.source!==identity)throw Error('场景与模型不匹配')
  validateCamera(s.camera);validateCamera(s.shot)
  if(!Number.isFinite(s.stage)||s.stage<0||s.stage>.6)throw Error('场景踏台高度无效')
  return readSupport(s.support)
 }
 function restore(s){
  const nextSupport=sceneOptions(s,source)
  controls.restore(s);stageSet(s.stage);applySupport(nextSupport);shot=structuredClone(s.shot);setRigCamera(s.camera);updatedSkin()
 }
 const ray=new T.Raycaster(),mouse=new T.Vector2()
 let mouseTool='move',mouseAxis='free',mouseFine=false
 function cursor(){canvas.style.cursor=mode==='pose'&&supported&&(mouseTool==='rotate'||gest?.rotating)?(gest?'grabbing':'grab'):''}
 function dragTool(tool,axis='free',fine=false){if(tool!==mouseTool||axis!==mouseAxis)up();mouseTool=tool;mouseAxis=axis;mouseFine=fine;cursor()}
 function cast(ev){const r=canvas.getBoundingClientRect();mouse.set((ev.clientX-r.left)/r.width*2-1,-(ev.clientY-r.top)/r.height*2+1);ray.setFromCamera(mouse,cam)}
 function down(ev){
  if(gest||mode!=='pose'||!supported||(ev.button!==0&&ev.button!==2))return
  const rotating=ev.button===2||mouseTool==='rotate'
  cast(ev);let hit=ray.intersectObjects([...marks.values()].filter(m=>m.visible),false)[0]
  if(hit){const front=ray.intersectObject(meshRoot,true)[0];if(front&&hit.distance>front.distance+.12&&!(xray&&hit.object.userData.bone===selected))hit=null}
  if(!hit&&!rotating)return
  if(hit)select(hit.object.userData.bone)
  if(!bones[selected])return
  gest={rotating,bone:selected,axis:mouseTool==='rotate'?mouseAxis:'free',id:ev.pointerId,x:ev.clientX,y:ev.clientY,moved:false}
  if(!rotating){gest.plane=new T.Plane().setFromNormalAndCoplanarPoint(cam.getWorldDirection(V()),hit.point);gest.last=hit.point.clone()}
  canvas.focus({preventScroll:true});canvas.setPointerCapture(ev.pointerId);ev.preventDefault();cursor()
 }
 function begin(){if(!gest.moved){notify('begin');gest.moved=true}}
 function drag(ev){
  if(!gest||ev.pointerId!==gest.id)return
  const dx=ev.clientX-gest.x,dy=ev.clientY-gest.y
  if(!gest.moved&&Math.hypot(dx,dy)<3)return
  if(gest.rotating){
   const sensitivity=(mouseFine||ev.shiftKey)?0.1:0.5
   const pitch=(gest.axis==='free'||gest.axis==='x')?dy*sensitivity:0
   const yaw=(gest.axis==='free'||gest.axis==='y')?dx*sensitivity:0
   const roll=gest.axis==='z'?-dx*sensitivity:0
   if(!pitch&&!yaw&&!roll)return
   begin()
   // Small increments honour the same joint limits even when the OS coalesces pointer events.
   const steps=Math.max(1,Math.ceil(Math.max(Math.abs(pitch),Math.abs(yaw),Math.abs(roll))/4))
   for(let i=0;i<steps;i++){if(yaw)controls.rotate(gest.bone,'y',yaw/steps);if(pitch)controls.rotate(gest.bone,'x',pitch/steps);if(roll)controls.rotate(gest.bone,'z',roll/steps)}
   updatedSkin()
  }else{cast(ev);const p=ray.ray.intersectPlane(gest.plane,V());if(!p)return;begin();move(gest.bone,p.clone().sub(gest.last));gest.last=p}
  gest.x=ev.clientX;gest.y=ev.clientY;ev.preventDefault()
 }
 function up(ev){if(!gest||ev&&ev.pointerId!==gest.id)return;const id=gest.id;gest=null;if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);cursor()}
 function menu(ev){if(mode==='pose'&&supported)ev.preventDefault()}
 function contextLost(ev){ev.preventDefault();notify('lost','3D 图形环境已中断，原姿势槽未更改。请关闭编辑器后重开。')}
 const evs={pointerdown:down,pointermove:drag,pointerup:up,pointercancel:up,lostpointercapture:up,contextmenu:menu,webglcontextlost:contextLost};Object.entries(evs).forEach(([e,h])=>canvas.addEventListener(e,h))
 // All three previews share one fitted camera. Neither the orbit nor the
 // adopted output shot is adjusted, even if WebGL or PNG encoding fails.
 function cancelArm(){armReceipt=null}
 function previewArm(side,id,view='当前方向'){
  cancelArm()
  if(!canBorrow||!host||dead||rend.getContext().isContextLost())throw Error('仅可在内置人体上借用手臂。')
  const directions={'当前方向':cam.position.clone().sub(orbit.target),'正面':V(0,0,1),'斜侧':V(side==='l'?1:-1,.2,1),'左侧':V(1,0,0),'右侧':V(-1,0,0),'背面':V(0,0,-1),'俯视':V(0,1,.15)}
  if(!Object.hasOwn(directions,view))throw Error('预览方向无效。')
  up()
  armTransfer??=createArmTransfer(host,bones,controls)
  const signature=JSON.stringify(pose()),result=armTransfer.setup(side,id,{stage,support})
  const {before,local,full,warnings,shift,kept,bounds}=result
  const old={size:rend.getSize(new T.Vector2()),ratio:rend.getPixelRatio(),helpers:helpers.visible}
  const width=480,height=560
  const refresh=()=>{
   host.updateMatrixWorld(true)
   meshRoot.traverse(o=>{if(o.isSkinnedMesh){o.boundingSphere=null;o.boundingBox=null;o.skeleton.update()}})
  }
  try{
   const images=controls.trial(()=>{
    controls.restore(full);refresh();bounds.expandByObject(meshRoot,true)
    if(pad.visible)bounds.expandByObject(pad)
    if(furniture.visible)bounds.expandByObject(furniture)
    const center=bounds.getCenter(V()),dir=directions[view].normalize()
    const c=new T.PerspectiveCamera(32,width/height,.02,100)
    c.position.copy(center).add(dir);c.lookAt(center)
    const right=V(1,0,0).applyQuaternion(c.quaternion),top=V(0,1,0).applyQuaternion(c.quaternion)
    const slope=Math.tan(rad(c.fov/2))
    let distance=.5
    for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
     const d=V(x,y,z).sub(center)
     distance=Math.max(distance,d.dot(dir)+1.08*Math.max(Math.abs(d.dot(right))/c.aspect,Math.abs(d.dot(top)))/slope)
    }
    c.position.copy(center).addScaledVector(dir,distance);c.updateMatrixWorld()
    helpers.visible=false
    rend.setPixelRatio(1);rend.setSize(width,height,false)
    return [before,local,full].map(state=>{
     controls.restore(state);refresh();rend.render(scene,c)
     const png=canvas.toDataURL('image/png')
     if(!png.startsWith('data:image/png;base64,')||rend.getContext().isContextLost())throw Error('手臂预览失败，原姿势未改动。')
     return png
    })
   })
   armReceipt={side,id,signature,allow:!warnings.length}
   return {images,warnings,shift,kept}
  }finally{
   helpers.visible=old.helpers
   rend.setPixelRatio(old.ratio);rend.setSize(old.size.x,old.size.y,false)
   refresh();draw()
  }
 }
 function acceptArm(side,id){
  const receipt=armReceipt;cancelArm()
  if(dead||!canBorrow||rend.getContext().isContextLost()||!receipt?.allow||receipt.side!==side||receipt.id!==id||
     receipt.signature!==JSON.stringify(pose()))throw Error('请先核对当前动作的借臂预览。')
  armTransfer.apply(side,id,{stage,support})
  updatedSkin()
 }
 function captureGeometry(out, includeBones) {
  const xyz=[], bounds=new T.Box3(), vertex=V(), right=V(), up=V(), back=V()
  scene.updateMatrixWorld(true)
  for(const root of [host,...(pad.visible?[pad]:[]),...(furniture.visible?[furniture]:[])])root.traverseVisible(obj=>{
   if(!obj.isMesh)return
   obj.updateWorldMatrix(true,false);obj.skeleton?.update()
   const count=obj.geometry.attributes.position.count
   for(let i=0;i<count;i++){
    obj.getVertexPosition(i,vertex).applyMatrix4(obj.matrixWorld)
    xyz.push(vertex.x,vertex.y,vertex.z);bounds.expandByPoint(vertex)
   }
  })
  if(!xyz.length)throw Error('模型没有可导出的可见表面。')
  const surfaceLength=xyz.length
  const t=out.target
  if(out.dir){
   const center=bounds.getCenter(V()), radius=bounds.getSize(V()).length()/2
   const semi=Math.atan(Math.tan(rad(cam.fov/2))*Math.min(.8,out.camera.aspect))
   const distance=Math.max(2.2,radius*1.09/Math.sin(semi))
   t.copy(center);out.camera.position.copy(center).addScaledVector(out.dir,distance)
  }
  out.camera.lookAt(t);out.camera.updateMatrixWorld(true)
  right.setFromMatrixColumn(out.camera.matrixWorld,0)
  up.setFromMatrixColumn(out.camera.matrixWorld,1)
  back.setFromMatrixColumn(out.camera.matrixWorld,2)
  if(includeBones)for(const [name,bone] of Object.entries(bones)){
   const joint=wp(bone)
   if(!major.includes(name)){xyz.push(joint.x,joint.y,joint.z);continue}
   // Enclose the projected joint glyph as well as its centre.
   for(const dx of [-.018,.018])for(const dy of [-.018,.018])for(const dz of [-.018,.018]){
    vertex.copy(joint).addScaledVector(right,dx).addScaledVector(up,dy).addScaledVector(back,dz)
    xyz.push(vertex.x,vertex.y,vertex.z)
   }
  }
  let surfaceNear=Infinity,surfaceFar=-Infinity
  for(let i=0;i<xyz.length;i+=3){
   vertex.set(xyz[i],xyz[i+1],xyz[i+2]).applyMatrix4(out.camera.matrixWorldInverse)
   xyz[i]=vertex.x;xyz[i+1]=vertex.y;xyz[i+2]=-vertex.z
   if(i<surfaceLength){surfaceNear=Math.min(surfaceNear,-vertex.z);surfaceFar=Math.max(surfaceFar,-vertex.z)}
  }
  const ySlope=Math.tan(rad(out.camera.fov/2))/out.camera.zoom
  const placement=fitPoseProjection(xyz,{slopeX:ySlope*out.camera.aspect,slopeY:ySlope,near:out.camera.near,far:out.camera.far,fit:out.fit})
  const [cx,cy,cz]=placement.shift
  const delta=right.multiplyScalar(cx).addScaledVector(up,cy).addScaledVector(back,cz)
  out.camera.position.add(delta);t.add(delta);out.camera.far=placement.far;out.camera.updateProjectionMatrix();out.camera.updateMatrixWorld(true)
  return {placement,depth:[Math.max(out.camera.near,surfaceNear+cz),Math.min(out.camera.far,surfaceFar+cz)]}
 }
 function buildSkeleton(){
  const sticks=new T.Group(), points=[], mapped=new Set(Object.values(bones))
  for(const [n,b] of Object.entries(bones)){
   if(n==='pelvis'||n==='Root')continue
   let parent=b.parent
   while(parent&&!mapped.has(parent))parent=parent.parent
   if(parent)points.push(wp(parent),wp(b))
  }
  const geometry=new T.BufferGeometry().setFromPoints(points)
  sticks.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color:0xffffff})))
  for(const n of major){
   if(!bones[n])continue
   const m=new T.Mesh(new T.SphereGeometry(.018,8,8),new T.MeshBasicMaterial({color:n.endsWith('_r')?0x76d9fb:0xffbc75}))
   m.position.copy(wp(bones[n]));sticks.add(m)
  }
  return sticks
 }
 function projectedLandmarks(c,w,h){
  return Object.fromEntries(Object.entries(bones).map(([name,bone])=>{
   const p=wp(bone).project(c)
   return [name,[(p.x+1)*w/2,(1-p.y)*h/2]]
  }))
 }
 async function captureBundle({frame='4:5',angle='当前机位',fit=true,channels=supported?['model','depth','skeleton']:['model','depth']}={}){
  if(!host||dead||rend.getContext().isContextLost())throw Error('模型或图形环境未就绪。')
  if(!Array.isArray(channels)||!channels.length||channels.length>3||new Set(channels).size!==channels.length||
      channels.some(ch=>!['model','depth','skeleton'].includes(ch)))throw Error('输出通道无效。')
  if(channels.includes('skeleton')&&!supported)throw Error('未映射模型不能导出人形骨架图。')
  const layout=poseFrame(frame), width=layout.width,height=layout.height
  if(angle!=='当前机位'&&!Object.hasOwn(angles,angle))throw Error('输出机位无效。')
  const c=cam.clone(),target=V()
  if(angle==='当前机位'){validateCamera(shot);c.position.fromArray(shot.p);target.fromArray(shot.t);c.zoom=shot.zoom}
  else c.zoom=1
  c.aspect=width/height
  const direction=angle==='当前机位'?null:(()=>{
    const [az,el]=angles[angle];return V(Math.sin(rad(az))*Math.cos(rad(el)),Math.sin(rad(el)),Math.cos(rad(az))*Math.cos(rad(el)))
  })()
  // Camera, pose and frame are frozen once. Do not adjust anything per channel.
  const {placement,depth}=captureGeometry({camera:c,target,dir:direction,fit},supported)
  const depthNear=depth[0],depthFar=Math.max(depthNear+.001,depth[1])
  const old={background:scene.background,material:scene.overrideMaterial,size:rend.getSize(new T.Vector2()),
    pixelRatio:rend.getPixelRatio(),space:rend.outputColorSpace,model:host.visible,pad:pad.visible,furniture:furniture.visible,grid:grid.visible,helpers:helpers.visible}
  const matte=channels.includes('model')?new T.MeshStandardMaterial({color:0x9fa3a6,roughness:.91,side:T.DoubleSide}):null
  const depthMat=channels.includes('depth')?new T.MeshDepthMaterial({side:T.DoubleSide}):null
  if(depthMat)depthMat.onBeforeCompile=shader=>{
    shader.uniforms.t8Near={value:c.near};shader.uniforms.t8Far={value:c.far}
    shader.uniforms.t8DepthMin={value:depthNear};shader.uniforms.t8DepthRange={value:depthFar-depthNear}
    const source='gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );'
    if(!shader.fragmentShader.includes(source))throw Error('当前图形引擎的深度着色器不匹配。')
    shader.fragmentShader='uniform float t8Near,t8Far,t8DepthMin,t8DepthRange;\n'+shader.fragmentShader.replace(source,
      'float z=-perspectiveDepthToViewZ(fragCoordZ,t8Near,t8Far); float rel=1.0-clamp((z-t8DepthMin)/t8DepthRange,0.,1.); gl_FragColor=vec4(vec3((18.+237.*rel)/255.),1.);')
  }
  const images={}
  let sticks=null
  try{
    rend.setPixelRatio(1);rend.setSize(width,height,false);helpers.visible=grid.visible=false
    if(channels.includes('skeleton')){sticks=buildSkeleton();scene.add(sticks)}
    const modelBg=new T.Color(0xf7f8f7),darkBg=new T.Color(0x000000)
    for(const channel of channels){
      const skeleton=channel==='skeleton'
      if(sticks)sticks.visible=skeleton
      host.visible=old.model&&!skeleton;pad.visible=old.pad&&!skeleton;furniture.visible=old.furniture&&!skeleton
      scene.overrideMaterial=channel==='depth'?depthMat:channel==='model'?matte:null
      scene.background=channel==='model'?modelBg:darkBg
      rend.outputColorSpace=channel==='depth'?T.LinearSRGBColorSpace:T.SRGBColorSpace
      rend.render(scene,c)
      if(rend.getContext().isContextLost())throw Error('导出时图形环境中断。')
      const url=canvas.toDataURL('image/png')
      if(!url.startsWith('data:image/png;base64,'))throw Error('PNG 像素导出失败。')
      images[channel]=url
    }
    return {images,frame:layout,angle,fit:Boolean(fit),adjusted:placement.adjusted,clipped:placement.bounds.clipped,
      bounds:placement.bounds,originalBounds:placement.original,camera:{type:'perspective',position:c.position.toArray(),target:target.toArray(),
        zoom:c.zoom,fov:c.fov,aspect:c.aspect,near:c.near,far:c.far,projection:c.projectionMatrix.toArray(),worldInverse:c.matrixWorldInverse.toArray()},
      depth:{min:depthNear,max:depthFar,encoding:'relative-camera-distance-near-bright',background:0,minForeground:18,maxForeground:255},
      ...(supported?{landmarks:projectedLandmarks(c,width,height)}:{})}
  }finally{
    if(sticks)release(sticks)
    scene.background=old.background;scene.overrideMaterial=old.material
    matte?.dispose();depthMat?.dispose();rend.outputColorSpace=old.space
    host.visible=old.model;pad.visible=old.pad;furniture.visible=old.furniture;grid.visible=old.grid;helpers.visible=old.helpers
    rend.setPixelRatio(old.pixelRatio);rend.setSize(old.size.x,old.size.y,false);draw()
  }
 }
 async function capture(depth=false,angle='当前机位'){
   const channel=depth==='skeleton'?'skeleton':depth?'depth':'model'
   return (await captureBundle({angle,channels:[channel],fit:false})).images[channel]
 }
 return {load,previewArm,acceptArm,cancelArm,mode:setMode,dragTool,select,move:(n,x,y,z)=>move(n,V(x,y,z)),rotate,hand,mirror,preset,lock,place,finger,xray:v=>{xray=v;draw()},stageSet,supportSet,supportPose,supportSnap,supportAudit,limbAudit:()=>controls.limbAudit(),inspectSide,pose,restore,view,adopt:()=>{shot=camera()},capture,captureBundle,resize,
  cancel:()=>{const changed=gest?.moved;up();return changed},get kind(){return kind},get supported(){return supported},get keys(){return Object.keys(bones)},get selected(){return selected},get modelSha(){return modelSha},
  dispose(){dead=true;armTransfer=armReceipt=null;cancelAnimationFrame(frame);observer.disconnect();orbit.dispose();Object.entries(evs).forEach(([e,h])=>canvas.removeEventListener(e,h));release(host);release(grid);release(pad);furniture.clear();propMesh.dispose();propMaterial.dispose();markerGeo.dispose();matList.forEach(m=>m.dispose());modelMaterial.dispose();rend.dispose();rend.forceContextLoss()}
 }
}
