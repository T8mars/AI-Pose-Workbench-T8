import * as T from './three.module.mjs'
import {OrbitControls} from './OrbitControls.mjs'
import {GLTFLoader} from './GLTFLoader.mjs'
import {prepareGLB} from './import.mjs'
import {mapHumanoid} from './mapping.mjs'
import {createPoseControls,validateCamera} from './kinematics.mjs'
import {POSE_PRESETS,POSE_PRESET_BY_ID} from './pose-presets.mjs'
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
 const markerGeo=new T.SphereGeometry(.025,14,12),marks=new Map(), matList=[],rigs=new Map()
 let host,meshRoot,bones={},controls,selected='hand_r',mode='pose',stage=0,shot,dead=false,gest=null,source='builtin',supported=false,kind='',boundsHeight=1.75
 let frame=0,edit=true,xray=false,exposed=false;const lastWarning={text:''}
 const modelMaterial=new T.MeshStandardMaterial({color:0xd4d9d7,roughness:.9,side:T.DoubleSide})
 const pad=new T.Mesh(new T.BoxGeometry(.64,1,.5),new T.MeshStandardMaterial({color:0xb1bab4}));scene.add(pad)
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
 function useCamera(c){cam.position.fromArray(c.p);orbit.target.fromArray(c.t);cam.zoom=c.zoom||1;cam.updateProjectionMatrix();orbit.update();draw()}
 function framed(dir){
  const bounds=new T.Box3(),v=V()
  host?.updateMatrixWorld(true);meshRoot?.traverse(m=>{if(!m.isMesh)return;m.skeleton?.update();for(let i=0;i<m.geometry.attributes.position.count;i++)bounds.expandByPoint(m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld))})
  if(stage>.001&&pad)bounds.expandByObject(pad)
  const t=bounds.isEmpty()?V(0,.88,0):bounds.getCenter(V())
  const radius=bounds.isEmpty()?.88:bounds.getSize(V()).length()/2
  const fov=Math.atan(Math.tan(rad(cam.fov/2))*Math.min(.8,cam.aspect||.8))
  const dist=Math.max(2.2,radius*1.09/Math.sin(fov))
  useCamera({p:t.clone().add(dir.normalize().multiplyScalar(dist)).toArray(),t:t.toArray(),zoom:1})
 }
 function view(name){const [az,el]=angles[name]||angles.正面;framed(V(Math.sin(rad(az))*Math.cos(rad(el)),Math.sin(rad(el)),Math.cos(rad(az))*Math.cos(rad(el))))}
 function release(root){const geometries=new Set(),materials=new Set(),textures=new Set(),skels=new Set();root?.traverse(x=>{if(x.geometry)geometries.add(x.geometry);if(x.skeleton)skels.add(x.skeleton);for(const m of [].concat(x.material||[]))if(m!==modelMaterial){materials.add(m);for(const t of Object.values(m))if(t?.isTexture)textures.add(t)}});for(const x of [...geometries,...materials,...textures,...skels])x.dispose();root?.removeFromParent()}
 const loader=new GLTFLoader(new T.LoadingManager().setURLModifier(url=>{if(!url.startsWith('blob:')&&!url.startsWith('data:'))throw Error('模型外部资源已阻止');return url}))
 async function load(asset=null,identity='builtin'){
  let data,intake=null;if(asset){intake=prepareGLB(asset);data=intake.data}else{const r=await fetch(new URL('./default-human.json',import.meta.url));if(!r.ok)throw Error('主档案中的人偶缺失，请重新完整解压');data=await r.text()}
  const gltf=await loader.parseAsync(data,'');if(dead){release(gltf.scene);throw Error('编辑器已关闭')}
  const object=gltf.scene;object.updateMatrixWorld(true);const box=new T.Box3().setFromObject(object,true),size=box.getSize(V()),center=box.getCenter(V()),longest=Math.max(size.x,size.y,size.z)
  if(!Number.isFinite(longest)||longest<=1e-5){release(object);throw Error('模型没有有效可见几何体')}
  const {bones:bmap,supported:valid,kind:kindText,detail,capabilities}=mapHumanoid(gltf,intake)
  object.traverse(x=>{
   if(x.isMesh&&!x.geometry.attributes.normal)x.geometry.computeVertexNormals()
   if(!asset&&x.isMesh){for(const m of [].concat(x.material||[]))m.dispose();x.material=modelMaterial}
  })
  // Build the entire candidate, including foot support locators, before retiring the previous scene.
  const nextHost=new T.Group(),scale=1.76/longest;let nextControls
  try{object.scale.multiplyScalar(scale);object.position.add(V(-center.x,-box.min.y,-center.z).multiplyScalar(scale));nextHost.add(object);nextHost.updateMatrixWorld(true);nextControls=createPoseControls(nextHost,bmap,{supported:valid,capabilities,say})}
  catch(error){release(nextHost);throw error}
  release(host);marks.clear();helpers.clear();matList.splice(0).forEach(m=>m.dispose())
  host=nextHost;meshRoot=object;scene.add(host);bones=bmap;source=identity;supported=valid;kind=kindText;controls=nextControls
  for(const n of Object.keys(bones)){if(valid){const m=new T.MeshBasicMaterial({color:0x168771,depthTest:true});matList.push(m);const dot=new T.Mesh(markerGeo,m);dot.userData.bone=n;helpers.add(dot);marks.set(n,dot)}}
  selected='hand_r';exposed=false;xray=false;view('正面');shot=camera();setMode(valid?'pose':'camera');stageSet(0);draw();return {kind,supported,bones:Object.keys(bones),detail,capabilities}
 }
 function select(n){if(!bones[n])return;exposed=true;selected=n;notify('select',n);draw()}
 function setMode(m){up();mode=m;orbit.enabled=mode==='camera'||!supported;cursor();draw()}
 // Pointer, keyboard, numeric controls and saved scenes all use the same kinematics.
 function updatedSkin(){meshRoot?.traverse(o=>{if(o.isSkinnedMesh){o.boundingSphere=null;o.boundingBox=null}});draw()}
 const action=method=>(...args)=>{controls?.[method](...args);updatedSkin()}
 const move=action('move'), rotate=action('rotate'), hand=action('hand'), finger=action('finger'), mirror=action('mirror'), lock=action('lock')
 function preset(id){const design=POSE_PRESET_BY_ID.get(id)?.pose;if(source!=='builtin'&&design)throw Error('这组预设适用于内置人体');up();controls?.preset(id);if(design)framed(cam.position.clone().sub(orbit.target));updatedSkin()}
 function place(n,toStage){controls?.place(n,toStage?stage:0,toStage?pad.position.x:undefined,toStage?pad.position.z:undefined);updatedSkin()}
 function pose(){return {v:1,source,...controls.state(),stage,shot:structuredClone(shot),camera:camera()}}
 function restore(s){
  if(!s||s.v!==1||s.source!==source)throw Error('场景与模型不匹配')
  validateCamera(s.camera);validateCamera(s.shot)
  if(!Number.isFinite(s.stage)||s.stage<0||s.stage>.6)throw Error('场景踏台高度无效')
  controls.restore(s);stageSet(s.stage);shot=structuredClone(s.shot);useCamera(s.camera);updatedSkin()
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
 async function capture(depth=false,angle='当前机位'){
  if(!host)throw Error('模型未就绪');const old=camera(),bg=scene.background,override=scene.overrideMaterial,size=rend.getSize(new T.Vector2()),pr=rend.getPixelRatio(),space=rend.outputColorSpace
  const skeleton=depth==='skeleton';const depthMat=depth===true?new T.MeshDepthMaterial():null;let sticks=null
  try{if(angle==='当前机位')useCamera(shot);else view(angle);helpers.visible=false;grid.visible=false
   if(skeleton){if(!supported)throw Error("未映射模型不能导出人形骨架图");sticks=new T.Group();const points=[],mapped=new Set(Object.values(bones));for(const [n,b] of Object.entries(bones)){if(n==='pelvis'||n==='Root')continue;let p=b.parent;while(p&&!mapped.has(p))p=p.parent;if(p)points.push(wp(p),wp(b))}const geo=new T.BufferGeometry().setFromPoints(points);sticks.add(new T.LineSegments(geo,new T.LineBasicMaterial({color:0xffffff})));for(const n of major){if(!bones[n])continue;const m=new T.Mesh(new T.SphereGeometry(.018,8,8),new T.MeshBasicMaterial({color:n.endsWith("_r")?0x76d9fb:0xffbc75}));m.position.copy(wp(bones[n]));sticks.add(m)}scene.add(sticks);host.visible=false;pad.visible=false}if(depthMat){let zmin=Infinity,zmax=-Infinity;cam.updateMatrixWorld();for(const root of [host,...(stage?[pad]:[])])root.traverse(obj=>{if(!obj.isMesh)return;obj.updateWorldMatrix(true,false);obj.skeleton?.update();const g=obj.geometry;for(let i=0;i<g.attributes.position.count;i++){const p=obj.getVertexPosition(i,V()).applyMatrix4(obj.matrixWorld).applyMatrix4(cam.matrixWorldInverse);zmin=Math.min(zmin,-p.z);zmax=Math.max(zmax,-p.z)}})
    depthMat.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('gl_FragColor = vec4( vec3( 1.0 - fragCoordZ ), opacity );','float viewZ=perspectiveDepthToViewZ(fragCoordZ, '+cam.near.toFixed(6)+', '+cam.far.toFixed(6)+'); float z=1.0-clamp((-viewZ-'+zmin.toFixed(6)+')/'+Math.max(.001,zmax-zmin).toFixed(6)+',0.,1.); gl_FragColor=vec4(vec3(z),1.);')};scene.overrideMaterial=depthMat;rend.outputColorSpace=T.LinearSRGBColorSpace}
   scene.background=new T.Color(depth?0x000000:0xf7f8f7);rend.setPixelRatio(1);rend.setSize(768,960,false);cam.aspect=.8;cam.updateProjectionMatrix();rend.render(scene,cam)
   return canvas.toDataURL('image/png')
  }finally{if(sticks){release(sticks);host.visible=true;pad.visible=stage>.001}scene.background=bg;scene.overrideMaterial=override;depthMat?.dispose();rend.outputColorSpace=space;helpers.visible=grid.visible=true;rend.setPixelRatio(pr);rend.setSize(size.x,size.y,false);cam.aspect=size.x/size.y;useCamera(old);draw()}
 }
 return {load,mode:setMode,dragTool,select,move:(n,x,y,z)=>move(n,V(x,y,z)),rotate,hand,mirror,preset,lock,place,finger,xray:v=>{xray=v;draw()},stageSet,pose,restore,view,adopt:()=>{shot=camera()},capture,resize,
  cancel:()=>{const changed=gest?.moved;up();return changed},get kind(){return kind},get supported(){return supported},get keys(){return Object.keys(bones)},get selected(){return selected},
  dispose(){dead=true;cancelAnimationFrame(frame);observer.disconnect();orbit.dispose();Object.entries(evs).forEach(([e,h])=>canvas.removeEventListener(e,h));release(host);release(grid);release(pad);markerGeo.dispose();matList.forEach(m=>m.dispose());modelMaterial.dispose();rend.dispose();rend.forceContextLoss()}
 }
}
