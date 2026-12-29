import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKey } from 'react'
import { Box } from 'lucide-react'
import { useBlocker } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useStudio } from '@/store/studioStore'
import { discardUnusedPoseScene, knownPoseModel, persistScene, reopenScene, type Output, type ScenePose, type Rig, type PoseCapabilities, type SupportPreset } from '@/lib/pose3dSession'
import { Pose3DArmPanel } from './Pose3DArmPanel'
import { usePoseInspection } from './Pose3DLimbPanel'
import { PoseTrace,type TraceControls } from './PoseTrace'
import { Pose3DSupportPanel } from './Pose3DSupportPanel'
import { Pose3DProjectPanel, downloadLocalBlob } from './Pose3DProjectPanel'
import { exportPoseProject, inspectPoseProject, MAX_POSE_MODEL, MAX_POSE_PROJECT, poseProjectFilename, poseSha, type PoseProject } from '@/lib/pose3dProject'
import type { PoseItem } from '@/types/gallery'
import { packagePoseOutputs, poseBundleFilename, poseOutputOptions, type PoseCaptureBundle, type PoseFrame, type PoseFrameId, type PoseOutputSettings } from '@/lib/pose3dOutput'
import { toast } from '@/lib/notifications'
import './pose3d.css'

const moduleUrl='/assets/pose3d/rig.mjs'
function PoseAction({title,action,selected}:{title:string;action:()=>void;selected?:boolean}) {
 return <button type="button" onClick={action} aria-pressed={selected} className={selected?'on':''}>{title}</button>
}

const views=['正面','俯视','仰视','侧面','斜侧']
type Preset={id:string;name:string;group:string;tags:string}
type Engine={createRig:(c:HTMLCanvasElement,fn:(k:string,v:string)=>void)=>Promise<Rig>;label:(name:string)=>string;posePresets?:Preset[];poseFrames:readonly PoseFrame[];supportPresets:readonly SupportPreset[]}
type ReviewedProject={archive:PoseProject;blob:Blob|null;needsModel?:boolean}
type Pending={type:'close'|'builtin'}|{type:'preset';id:string;name:string}|{type:'import';file:File}|{type:'project';review:ReviewedProject}
const why=(e:unknown)=>e instanceof Error?e.message:String(e)
const common=['Root','pelvis','spine_03','head','lowerarm_l','lowerarm_r','hand_l','hand_r','calf_l','calf_r','foot_l','foot_r']
const fingerNames=/^(thumb|index|middle|ring|pinky)_/
const handNames=/^(hand|thumb|index|middle|ring|pinky)_/
const groups=['常用','躯干','左臂','右臂','左手','右手','左腿','右腿','全部']
function inGroup(n:string,g:string){
 if(g==='全部')return true
 if(g==='常用')return common.includes(n)
 if(g==='躯干')return /^(Root|pelvis|spine_\d+|neck_\d+|head)$/.test(n)
 if(!n.endsWith(g.startsWith('左')?'_l':'_r'))return false
 return g.endsWith('臂')?/^(clavicle|upperarm|lowerarm|hand)_/.test(n):g.endsWith('腿')?/^(thigh|calf|foot|ball)_/.test(n):handNames.test(n)
}
const NO_CAPS:PoseCapabilities={calibrated:false,hand:{l:false,r:false}}
const outputNames={model:'灰模',depth:'深度图',skeleton:'骨架图'} as const
function outputInfo(bundle:PoseCaptureBundle) {
 return `${bundle.frame.width} × ${bundle.frame.height} · ${bundle.clipped?'画面有裁切':bundle.adjusted?'已自动调整取景，人物完整入框':'人物完整入框'}`
}
function downloadPoseZip(bytes:Uint8Array,name:string){
 downloadLocalBlob(new Blob([new Uint8Array(bytes)],{type:'application/zip'}),name)
}

export function Pose3DEntry({initial,label}:{initial?:PoseItem|null;label?:string}={}){
 const [open,setOpen]=useState(false),trigger=useRef<HTMLButtonElement>(null)
 const {recipe,setPose,photoLocks,setPhotoLocks}=useStudio()
 const latest=useRef({recipe,photoLocks})
 useLayoutEffect(()=>{latest.current={recipe,photoLocks}},[recipe,photoLocks])
 // A 3D edit may take minutes. Only the explicit "use" action may ask to
 // unlock this slot. A late capture must never overwrite another change.
 function usePose(pose:PoseItem):false|void {
  if(recipe!==latest.current.recipe||photoLocks!==latest.current.photoLocks)return false
  if(!recipe.pose||!photoLocks.pose)return setPose(pose)
  if(!window.confirm('合成台的姿势已固定。解除姿势固定并换成这张 3D 参考吗？人像和服装不会改变。'))return false
  setPhotoLocks({...photoLocks,pose:false})
  let changed=false
  try{
   changed=setPose(pose)!==false
   if(!changed)return false
  }finally{if(!changed)setPhotoLocks(photoLocks)}
 }
 const item=initial===undefined?recipe.pose:initial
 const returnFocus=useRef(false)
 useLayoutEffect(()=>{
  if(!open&&returnFocus.current){returnFocus.current=false;trigger.current?.focus({preventScroll:true})}
 },[open])
 const leave=()=>{returnFocus.current=true;setOpen(false)}
 return <><Button ref={trigger} type="button" variant="outline" onClick={()=>setOpen(true)}><Box/>{label||(item?.pose3dSceneId?'编辑 3D 姿势':'3D 摆姿')}</Button>
 {open&&<Editor initial={item} leave={leave} use={usePose}/>}</>
}

function Editor({initial,leave,use:applyPose}:{initial:PoseItem|null|undefined;leave:()=>void;use:(x:PoseItem)=>void|false}){
 const dialog=useRef<HTMLDialogElement>(null),canvas=useRef<HTMLCanvasElement>(null),file=useRef<HTMLInputElement>(null)
 const trace=useRef<TraceControls>(null)
 const [traceMount,setTraceMount]=useState<HTMLDivElement|null>(null)
 const safeButton=useRef<HTMLButtonElement>(null),priorFocus=useRef<HTMLElement|null>(null)
 const rig=useRef<Rig|null>(null),model=useRef<Blob|null>(null)
 const [surface,setSurface]=useState<{rig:Rig;engine:Engine}|null>(null)
 // The mutable scene stays outside React. Publish only panel data on a scene
 // change; typing a title or selecting an output must not copy the whole rig.
 const [panel,setPanel]=useState<{
  state:Pick<ScenePose,'source'|'stage'|'locks'|'support'>|null;back:boolean;forward:boolean;external:boolean
 }>({state:null,back:false,forward:false,external:false})
 const history=useRef<{back:ScenePose[];forward:ScenePose[]}>({back:[],forward:[]})
 const [version,refresh]=useState(0),[source,setSource]=useState('正在打开 3D 场景…'),[keys,setKeys]=useState<string[]>([])
 const inspection=usePoseInspection(version)
 useEffect(()=>{trace.current?.hide()},[inspection.inspecting])
 const [caps,setCaps]=useState(NO_CAPS),[detail,setDetail]=useState('')
 const [part,setPart]=useState('hand_r'),[canPose,setCanPose]=useState(false),[mode,setMode]=useState<'pose'|'camera'>('pose')
 const [presetGroup,setPresetGroup]=useState('全部'),[presetSearch,setPresetSearch]=useState(''),[presetId,setPresetId]=useState('')
 const [output,setOutput]=useState<Output>(initial?.pose3dOutput||'model'),[name,setName]=useState(initial?.pose3dSceneId?initial.姿势名称:'我的 3D 姿势')
 const [msg,say]=useState(''),[busy,setBusy]=useState(true),[ready,setReady]=useState(false),[small,setSmall]=useState(false)
 const [dragTool,setDragTool]=useState<'move'|'rotate'>('move'),[dragAxis,setDragAxis]=useState<'free'|'x'|'y'|'z'>('free')
 useEffect(()=>{if(ready)rig.current?.dragTool(dragTool,dragAxis,small)},[ready,dragTool,dragAxis,small])
 const [xray,setXray]=useState(false),[group,setGroup]=useState('常用'),[pending,setPending]=useState<Pending|null>(null),[preview,setPreview]=useState<PoseCaptureBundle|null>(null)
 const [outputSettings,setOutputSettings]=useState<PoseOutputSettings>(()=>poseOutputOptions(undefined))
 const [projectReview,setProjectReview]=useState<ReviewedProject|null>(null)
 const dirty=useRef(false),active=useRef(true),lost=useRef(false),selectedJoint=useRef('')
 useBlocker({shouldBlockFn:()=>{if(!dirty.current)return false;say('有尚未保存的修改。请先保存，或关闭摆姿台并选择放弃修改。');return true},enableBeforeUnload:false})
 const bump=(scene=rig.current?.pose())=>{
  const {back,forward}=history.current
  const state=scene?{source:scene.source,stage:scene.stage,locks:scene.locks,support:scene.support}:null
  setPanel({state,back:back.length>0,forward:forward.length>0,external:!!model.current})
  refresh(i=>i+1);setPreview(null)
 }
 const record=(s:ScenePose,now:ScenePose)=>{const h=history.current;h.back.push(s);if(h.back.length>36)h.back.shift();h.forward=[];dirty.current=true;bump(now)}
 function hist(redo=false){
  const r=rig.current;if(!r||!ready||busy||pending)return
  const h=history.current,from=redo?h.forward:h.back,to=redo?h.back:h.forward
  const s=from.at(-1);if(!s)return
  inspection.back()
  const prev=r.pose()
  try{r.restore(s);trace.current?.hide();from.pop();to.push(prev);dirty.current=true;bump()}catch(e){say('无法恢复这一步：'+why(e))}
 }
 function edit(f:(r:Rig)=>void,confirmed=false){
  const r=rig.current;if(!r||!ready||busy||pending&&!confirmed)return
  const before=r.pose()
  try{f(r);const now=r.pose();if(JSON.stringify(before.camera)!==JSON.stringify(now.camera))trace.current?.hide();if(JSON.stringify(before)!==JSON.stringify(now))record(before,now)}catch(e){say('操作未完成：'+why(e))}
 }
 async function loadModel(r:Rig,blob:Blob|null,id='builtin',s?:ScenePose,obsolete=()=>!active.current,project?:NonNullable<PoseProject['editor']>){
  inspection.back()
  const result=await r.load(blob?await blob.arrayBuffer():null,id,s,project?.model.sha256,project?.controls.joint)
  if(obsolete())return
  if(lost.current)throw Error('图形环境不可用，请关闭后重开。')
  const ks=result.bones,sel=project?.controls.joint??(ks.includes('hand_r')?'hand_r':ks[0]||'')
  trace.current?.clear()
  model.current=blob;history.current={back:[],forward:[]};setKeys(ks);setPart(sel);setGroup(common.includes(sel)?'常用':'全部')
  setPresetGroup('全部');setPresetSearch('');setPresetId('')
  const nextMode=result.supported?(project?.controls.mode??'pose'):'camera'
  setMode(nextMode);r.mode(nextMode);if(sel)r.select(sel)
  setXray(false);setSource(result.kind);setCanPose(result.supported)
  setCaps(result.capabilities??(blob?NO_CAPS:{calibrated:true,hand:{l:true,r:true}}));setDetail(result.detail||'')
  setReady(true);if(!result.supported)setOutput(o=>o==='skeleton'?'model':o)
  selectedJoint.current=sel
  setOutputSettings(poseOutputOptions(s?.outputSettings));bump();dirty.current=false
 }
 // Use the current model loader without recreating the canvas on every inspection.
 const initializeModel=useEffectEvent(loadModel)
 const first=useRef(initial)
 useEffect(()=>{let stale=false;active.current=true;lost.current=false;const dlg=dialog.current!;dlg.showModal()
  const unload=(e:BeforeUnloadEvent)=>{if(dirty.current){e.preventDefault();e.returnValue=''}}
  window.addEventListener('beforeunload',unload)
  // Public modules must stay native imports in both Vite dev and packaged builds.
  void (async()=>{try{const nativeUrl=new URL(moduleUrl,window.location.href).href
   const lib:Engine=await import(/* @vite-ignore */ nativeUrl);if(stale)return
   const r=await lib.createRig(canvas.current!,(k,v)=>{
    if(stale)return
    if(k==='begin'&&rig.current){const before=rig.current.pose();record(before,before)}
    if(k==='select'){
     if(selectedJoint.current!==v)dirty.current=true
     selectedJoint.current=v;setPart(v);setGroup(g=>inGroup(v,g)?g:'全部')
    }
    if(k==='status'||k==='lost')say(v)
    if(k==='lost'){trace.current?.clear();lost.current=true;setSurface(null);setReady(false);setSource('图形环境已中断');setPreview(null)}
   })
   if(stale){r.dispose();return}rig.current=r
   if(!lost.current)setSurface({rig:r,engine:lib})
   const item=first.current,id=item?.pose3dSceneId
   if(id){
    // An existing picture is never silently replaced by the default mannequin on a failed read.
    const {scene,blob}=await reopenScene(id);if(stale)return
    await initializeModel(r,blob||null,scene.source,scene,()=>stale)
    if(!stale&&views.includes(item.角度)){r.view(item.角度);r.adopt()}
   }else await initializeModel(r,null,'builtin',undefined,()=>stale)
  }catch(e){if(!stale){setReady(false);setSource('场景未打开');say('无法打开场景：'+why(e))}}finally{if(!stale)setBusy(false)}})()
  return ()=>{stale=true;active.current=false;window.removeEventListener('beforeunload',unload);rig.current?.dispose();rig.current=null;dlg.close()}
 },[])
 // Restore focus as the inert state clears, before the next input event.
 // A frame callback here can steal a user's selection while renaming the pose.
 useLayoutEffect(()=>{
  if(pending){safeButton.current?.focus();return}
  const el=priorFocus.current
  if(!el)return
  priorFocus.current=null
  if(el.isConnected&&!el.hidden&&el.getBoundingClientRect().width)el.focus()
  else canvas.current?.focus()
 },[pending])
 function applyPreset(id:string,name:string,confirmed=false){
  const scene=panel.state
  if(!confirmed&&scene&&(Object.keys(scene.locks).length||scene.support?.contacts.length)){
   priorFocus.current=document.activeElement as HTMLElement
   setPending({type:'preset',id,name});return
  }
  edit(x=>{x.preset(id);say('已应用「'+name+'」，未更改合成台参考。')},confirmed)
 }
 function continueEditing(){setPending(null)}
 function requestAction(action:Pending){
  if(pending||busy&&ready)return
  if(dirty.current){priorFocus.current=document.activeElement as HTMLElement;setPending(action)}else void perform(action)
 }
 async function perform(action:Pending){
  priorFocus.current=null
  setPending(null)
  if(action.type==='close'){leave();return}
  if(action.type==='preset'){applyPreset(action.id,action.name,true);return}
  const r=rig.current;if(!r||busy||lost.current)return
  setBusy(true)
  try{
   if(action.type==='project'){
    const {archive,blob}=action.review
    const editor=archive.editor
    if(!editor)return
    await loadModel(r,blob,editor.scene.source,editor.scene,()=>!active.current,editor)
    if(!active.current)return
    setName(archive.title);setOutput(editor.controls.output);setProjectReview(null)
    say('工程已打开，可以继续摆姿。原图库、当前配方和工程文件均未改动。')
    return
   }
   if(action.type==='import'){
    const f=action.file
    const hash=await poseSha(await f.arrayBuffer())
    if(!active.current)return
    await loadModel(r,f,hash);if(!active.current)return
    setName(f.name.replace(/\.(?:glb|vrm)$/i,'')||'导入的 3D 姿势');say('模型已在本机打开，尚未保存；未上传。')
   }else{
    await loadModel(r,null);if(!active.current)return
    setName('我的 3D 姿势');setOutput('model');say('已新建内置人体场景；原参考图未改动。')
   }
   setProjectReview(null);dirty.current=true
  }catch(e){if(active.current){
   say(why(e))
   if(action.type==='project')setProjectReview({archive:{...action.review.archive,editor:undefined,reason:'模型或骨骼不兼容。当前场景未更换，仍可另存原快照。'},blob:null})
  }}
  finally{if(active.current)setBusy(false)}
 }
 function chooseFile(f?:File){
  if(file.current)file.current.value=''
  if(!f||busy||pending)return
  if(f.size>48*1024*1024||!(/\.(glb|vrm)$/i.test(f.name))){say('请选择 48 MiB 以内的单文件 .glb 或 .vrm');return}
  requestAction({type:'import',file:f})
 }
 async function inspectProject(file:File){
  if(busy||pending||lost.current)return
  setProjectReview(null)
  if(file.size>MAX_POSE_PROJECT||!/\.zip$/i.test(file.name)){say('请选择 60 MiB 以内的工程 ZIP。');return}
  setBusy(true)
  try{
   const archive=await inspectPoseProject(file)
   const image=await createImageBitmap(archive.snapshot)
   try{if(image.width!==archive.width||image.height!==archive.height)throw Error('工程快照像素不匹配。')}finally{image.close()}
   const editor=archive.editor
   let blob=editor?.embedded??null
   let needsModel=false
   if(editor?.model.kind==='local'){
    blob=rig.current?.modelSha===editor.model.sha256?model.current:await knownPoseModel(editor.model.sha256)
    if(blob&&await poseSha(await blob.arrayBuffer())!==editor.model.sha256)blob=null
    if(!blob){needsModel=true;archive.reason='包内未附模型，本机也没有同指纹模型。可以先提取快照，或选择完全相同的源文件。'}
   }
   if(active.current){
    setProjectReview({archive,blob,needsModel});say('工程已验证，可先预览。尚未更换当前场景。')
   }
  }catch(e){if(active.current)say('未打开工程：'+why(e))}
  finally{if(active.current)setBusy(false)}
 }
 async function locateProjectModel(file:File){
  const matched=projectReview
  if(busy||!matched?.needsModel||!matched.archive.editor)return
  if(file.size>MAX_POSE_MODEL||!/\.(?:glb|vrm)$/i.test(file.name)){say('请选择 48 MiB 以内的原始 GLB / VRM。');return}
  setBusy(true)
  try{
   if(await poseSha(await file.arrayBuffer())!==matched.archive.editor.model.sha256)throw Error('不是工程使用的源模型，模型指纹不符。')
   if(active.current){setProjectReview({archive:{...matched.archive,reason:undefined},blob:file});say('源模型指纹一致，可以打开工程。')}
  }catch(e){if(active.current)say(why(e))}
  finally{if(active.current)setBusy(false)}
 }
 async function saveProject(includeModel:boolean){
  const r=rig.current
  if(!r||!ready||busy||pending||lost.current)return
  setBusy(true)
  try{
   const title=name.trim().slice(0,70)||'我的 3D 姿势'
   if(!inspection.check(r,true))return
   const scene={...r.pose(),outputSettings}
   const snapshot=await r.captureBundle({...outputSettings,channels:['model']})
   if(!active.current||lost.current)return
   const snapshotUrl=snapshot.images.model
   if(!snapshotUrl)throw Error('无法渲染工程快照。')
   // Export captures existing state; it does not persist to the library or recipe.
   const data=await exportPoseProject({scene,title,modelBlob:model.current,modelSha:r.modelSha,includeModel,settings:{output,joint:canPose?part:null,mode},snapshotUrl})
   if(!active.current||lost.current)return
   downloadPoseZip(data,poseProjectFilename(title))
   dirty.current=false
   say('已导出可编辑工程 ZIP。它与参考 PNG 不同，未改动图库或配方。')
  }catch(e){if(active.current)say('未导出工程：'+why(e))}
  finally{if(active.current)setBusy(false)}
 }
 async function finish(action:'use'|'save'|'five'|'preview'|'bundle'){
  const r=rig.current
  if(!r||!ready||busy||pending||lost.current)return
  setBusy(true)
  try{
   const title=name.trim().slice(0,70)||'我的 3D 姿势'
   if(!inspection.check(r,action!=='preview'))return
   const allChannels:Output[]=canPose?['model','depth','skeleton']:['model','depth']
   if(action==='preview'||action==='bundle'){
    const capture=preview ?? await r.captureBundle({...outputSettings,channels:allChannels})
    if(!active.current||lost.current)return
    setPreview(capture)
    if(action==='preview')return
    if(capture.clipped&&!window.confirm('当前取景有裁切，确定按这个画面导出吗？'))return
    const bytes=await packagePoseOutputs(capture)
    if(!active.current||lost.current)return
    downloadPoseZip(bytes,poseBundleFilename(title,outputSettings.frame))
    say('已生成同机位通道包。不会替换已入库的图。')
    return
   }
   const angles=action==='five'?views:['当前机位']
   const shots:{angle:string;url:string;width:number;height:number}[]=[]
   const cropped=[]
   for(const angle of angles){
    const capture=angle==='当前机位'&&preview?.images[output]?preview:await r.captureBundle({...outputSettings,angle,channels:[output]})
    if(!active.current||lost.current)return
    if(capture.clipped)cropped.push(angle)
    const url=capture.images[output]
    if(!url)throw Error('未生成选中的输出通道。')
    shots.push({angle,url,width:capture.frame.width,height:capture.frame.height})
   }
   if(cropped.length&&!window.confirm(cropped.join('、')+'有裁切，确定按这个画面保存吗？'))return
   const rows=await persistScene({...r.pose(),outputSettings},model.current,title,output,shots,action!=='use')
   if(action==='use'){
     let applied=false
     try{applied=active.current&&applyPose(rows[0])!==false}
     finally{if(!applied)await discardUnusedPoseScene(rows[0].pose3dSceneId!)}
     if(!applied){
      if(active.current)say('已取消替换，原姿势未改动。可继续编辑或存为我的姿势。')
      return
     }
    }
   if(!active.current)return
   dirty.current=false
   toast.success(action==='use'?'已替换姿势参考，未提交生成':action==='five'?'五张参考已保存到自定义姿势':'已保存到自定义姿势');leave()
  }catch(e){if(active.current)say('未保存：'+why(e))}finally{if(active.current)setBusy(false)}
 }
 const r=surface?.rig??null,engine=surface?.engine,st=ready?panel.state:null,side=part.endsWith('_l')?'l':'r'
 const select=(n:string)=>{setPreview(null);r?.select(n);setPart(n)}
 function changeMode(next:'pose'|'camera'){
  if(next!==mode)dirty.current=true
  r?.mode(next);setMode(next);setPreview(null)
 }
 const setGrouping=(g:string)=>{setGroup(g);if(!inGroup(part,g)){const wrist=g==='左手'?'hand_l':g==='右手'?'hand_r':'';const n=keys.includes(wrist)?wrist:keys.find(k=>inGroup(k,g));if(n)select(n)}}
 const selOutput=(o:Output)=>{if(o!==output){setOutput(o);dirty.current=true}}
 const setFrame=(frame:PoseFrameId)=>{setOutputSettings(previous=>({...previous,frame}));setPreview(null);dirty.current=true}
 const setFit=(fit:boolean)=>{setOutputSettings(previous=>({...previous,fit}));setPreview(null);dirty.current=true}
 const currentFrame=engine?.poseFrames.find(frame=>frame.id===outputSettings.frame)
 const previewUrl=preview?.images[output]
 const label=(n:string)=>n==='Root'?'整体根（Root）':engine?.label(n)||n
 function switchToView(v:string) {
  trace.current?.hide();inspection.back();r?.view(v);setPreview(null)
 }
 const nudge=(i:number,fine=small)=>edit(x=>{const a=(fine ? .005 : .03)*([1,3,5].includes(i)?-1:1);x.move(part,i<2?a:0,i===2||i===3?a:0,i>=4?a:0)})
 function dismissProjectReview(){
  setProjectReview(null);say('已关闭工程预览，当前场景未改动。')
  canvas.current?.focus({preventScroll:true})
 }
 function escape(){
  if(pending){continueEditing();return}
  if(busy&&ready)return
  if(projectReview){dismissProjectReview();return}
  if(preview){setPreview(null);canvas.current?.focus();return}
  if(r?.cancel()){hist();return}
  requestAction({type:'close'})
 }
 function onKeys(e:ReactKey<HTMLDialogElement>){
  if(e.nativeEvent.isComposing||e.key==='Process')return
  if(e.key==='Escape'){
   e.preventDefault();e.stopPropagation()
   escape();return
  }
  if(!ready||busy||pending)return
  if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
  if(!e.altKey&&(e.ctrlKey||e.metaKey)){
   const k=e.key.toLowerCase();if(k==='z'||k==='y'){e.preventDefault();e.stopPropagation();hist(k==='y'||e.shiftKey)}return
  }
  if(e.target!==canvas.current||!canPose||mode!=='pose'||preview||e.altKey)return
  const i=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown'].indexOf(e.key)
  if(i>=0){e.preventDefault();e.stopPropagation();nudge(i,small||e.shiftKey)}
 }
 const activeGroups=groups.filter(g=>keys.some(n=>inGroup(n,g)))
 const presets=!panel.external&&caps.calibrated?(engine?.posePresets??[]):[]
 const categories=[...new Set(presets.map(p=>p.group))]
 const q=presetSearch.trim().toLowerCase()
 const visiblePresets=presets.filter(p=>(presetGroup==='全部'||p.group===presetGroup)&&(!q||[p.name,p.tags,p.group].join(' ').toLowerCase().includes(q)))
 const nextPreset=visiblePresets.find(p=>p.id===presetId)??visiblePresets[0]
 return <dialog ref={dialog} aria-labelledby="p3d-title" className="p3d" onCancel={e=>{e.preventDefault();escape()}} onKeyDown={onKeys}>
 <header><div><h2 id="p3d-title">3D 摆姿台</h2><small>{source}</small></div><button type="button" aria-label="关闭摆姿台" disabled={!!pending||busy&&ready} onClick={()=>requestAction({type:'close'})}>关闭</button></header>
 <div className="p3d-main" inert={!!pending}><div className="p3d-stage"><canvas ref={canvas} tabIndex={ready?0:-1} aria-label="3D 人体编辑视口" aria-describedby="p3d-hint" style={{pointerEvents:ready&&!busy?'auto':'none'}}
   onPointerDownCapture={()=>{if(mode==='camera')trace.current?.hide()}}
   onWheelCapture={()=>{if(mode==='camera')trace.current?.hide()}}/>
 <div ref={setTraceMount} className="p3d-trace-mount"/>{
 preview&&previewUrl&&<div className="p3d-preview">
  <img src={previewUrl} alt="实际输出参考图"/>
  <div className="p3d-preview-tools">
   <div role="group" aria-label="同机位通道预览">
    {(Object.keys(outputNames) as Output[]).filter(key=>preview.images[key]).map(key=><PoseAction key={outputNames[key]} title={outputNames[key]} action={()=>selOutput(key)} selected={output===key}/>)}
   </div>
   <button type="button" onClick={()=>setPreview(null)}>返回编辑</button>
  </div>
  <p className="p3d-preview-info" role="status">{outputInfo(preview)}</p>
 </div>}
 {!preview&&<span id="p3d-hint" className="p3d-hint">{!ready?'场景未就绪':mode==='camera'?'拖动旋转镜头，滚轮缩放；采用视角才改变输出':dragTool==='rotate'?'旋转「'+label(part)+'」：'+(dragAxis==='free'?'横拖左右转，竖拖前后转':dragAxis==='x'?'上下拖动绕 X 轴转动':'左右拖动绕 '+dragAxis.toUpperCase()+' 轴转动')+'；按住 Shift 精调。':'左键拖彩点移动；右键拖动旋转关节。方向键移动，PgUp / PgDn 前后，Shift 精调。'}</span>}</div>
 <aside><label>姿势名称<input value={name} maxLength={70} disabled={busy||!ready} onChange={e=>{setName(e.target.value);dirty.current=true}}/></label>
 <div className="p3d-row"><input hidden type="file" accept=".glb,.vrm,model/gltf-binary" ref={file} onChange={e=>chooseFile(e.target.files?.[0])}/>
 <button type="button" disabled={busy||!r} onClick={()=>file.current?.click()}>导入 GLB</button>
 <button type="button" disabled={busy||!r||(ready&&!panel.external&&!initial?.pose3dSceneId)} onClick={()=>requestAction({type:'builtin'})}>{!ready&&!busy?'新建内置场景':'使用内置人体'}</button></div>
 {initial?.pose3dSceneId&&<p className="p3d-detail">原图保留。存为我的姿势会新增副本；只有“使用此姿势”才替换合成台姿势槽。</p>}
 <div className="p3d-row" data-version={version}><button disabled={busy||!ready||!panel.back} onClick={()=>hist()}>撤销</button><button disabled={busy||!ready||!panel.forward} onClick={()=>hist(true)}>重做</button></div>
 {canPose&&<fieldset disabled={!ready||busy}><legend>人物关节</legend>
 <div className="p3d-row"><select aria-label="关节分组" value={group} onChange={e=>setGrouping(e.target.value)}>{activeGroups.map(n=><option key={n}>{n}</option>)}</select>
 <select aria-label="选择关节" value={part} onChange={e=>select(e.target.value)}>{keys.filter(n=>inGroup(n,group)).map(n=><option key={n} value={n}>{label(n)}</option>)}</select></div>
 <div className="p3d-row" role="group" aria-label="鼠标操作">
  {<PoseAction title='移动关节' action={()=>{setDragTool('move');changeMode('pose')}} selected={mode==='pose'&&dragTool==='move'}/>}
  {<PoseAction title='旋转关节' action={()=>{setDragTool('rotate');changeMode('pose')}} selected={mode==='pose'&&dragTool==='rotate'}/>}
 </div>
 {dragTool==='rotate'&&mode==='pose'&&<label>旋转方式 <select aria-label="鼠标旋转轴" value={dragAxis} onChange={e=>setDragAxis(e.target.value as typeof dragAxis)}>
  <option value="free">自由转动（横拖 / 竖拖）</option><option value="x">X · 俯仰（竖拖）</option><option value="y">Y · 转向（横拖）</option><option value="z">Z · 侧倾（横拖）</option>
 </select></label>}
 </fieldset>}
 <fieldset disabled={busy||!ready}><legend>视角</legend><div className="p3d-row">
 {canPose&&<PoseAction title='摆姿' action={()=>changeMode('pose')} selected={mode==='pose'}/>}
 {<PoseAction title='观察镜头' action={()=>changeMode('camera')} selected={mode==='camera'}/>}</div>
 <div className="p3d-row">{views.map(v=><PoseAction key={v} title={v} action={()=>switchToView(v)}/>)}</div>{!inspection.inspecting&&<PoseAction title='采用当前视角' action={()=>{edit(x=>x.adopt());say('已设为输出机位')}}/>}</fieldset>
 <PoseTrace controls={trace} mount={traceMount} disabled={busy||!ready} preview={!!preview}/>
 {canPose&&<><fieldset disabled={!ready||busy}><legend>姿势预设</legend><div className="p3d-row">{(caps.calibrated?['自然站立','坐姿','迈步','扶腰']:['自然站立']).map(n=><PoseAction key={n} title={n} action={()=>applyPreset(n,n)}/>)}</div>
 {presets.length>0&&<div className="p3d-presets">
  <div><label>分类<select aria-label="预设分类" value={presetGroup} onChange={e=>setPresetGroup(e.target.value)}>{['全部',...categories].map(n=><option key={n}>{n}</option>)}</select></label>
  <label>搜索<input type="search" aria-label="搜索姿势预设" value={presetSearch} maxLength={80} placeholder="如：芭蕾、直拳、深蹲" onChange={e=>setPresetSearch(e.target.value)}/></label></div>
  <label>选择姿势<select aria-label="选择姿势预设" value={nextPreset?.id??''} disabled={!nextPreset} onChange={e=>setPresetId(e.target.value)}>{!nextPreset&&<option value="">没有匹配的姿势</option>}{visiblePresets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
  <div className="preset-actions"><small aria-live="polite">{visiblePresets.length} 个结果 · 可继续旋转关节或撤销</small>
  {ready&&r&&nextPreset&&/^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(part)&&
    <Pose3DArmPanel rig={r} preset={nextPreset} side={side} edit={edit} say={say}/>}
  <button type="button" disabled={!nextPreset} onClick={()=>nextPreset&&applyPreset(nextPreset.id,nextPreset.name)}>应用整套预设</button></div>
 </div>}</fieldset><fieldset disabled={!ready||busy}><legend>精调与锁定</legend>
 <label><input type="checkbox" checked={xray} onChange={e=>{setXray(e.target.checked);r?.xray(e.target.checked)}}/> 透视所选关节</label>
 <label><input type="checkbox" checked={small} onChange={e=>setSmall(e.target.checked)}/> 精调（{small?'0.5 cm / 1°':'3 cm / 5°'}）</label>
 <small>{part==='Root'?'移动整个人物；XYZ 围绕整体根旋转。':part==='pelvis'?'移动骨盆带动子骨链；已锁的手脚尽量停留在锁点。':part.startsWith('hand_')||part.startsWith('foot_')?'移动手脚目标，带动整条肢体。':/^(lowerarm|calf)_/.test(part)?'移动改变肘膝弯向；XYZ 调整所选关节自身的旋转。':'移动会带动上级骨骼，使所选点换位；XYZ 调整所选关节自身的旋转。'}</small>
 <div className="p3d-row">{['左','右','上','下','前','后'].map((n,i)=><PoseAction key={n} title={n} action={()=>nudge(i)}/>)}</div>
 <div className="p3d-row">{['X−','X+','Y−','Y+','Z−','Z+'].map((n,i)=><PoseAction key={n} title={n} action={()=>edit(x=>x.rotate(part,n[0].toLowerCase(),(i%2?1:-1)*(small?1:5)))}/>)}</div>
 {caps.calibrated&&caps.hand[side]&&handNames.test(part)&&<div className="p3d-row">{['放松','张开','握拳','食指指向','双指V'].map(n=><PoseAction key={n} title={n} action={()=>edit(x=>x.hand(part,n))}/>)}{caps.hand[side==='l'?'r':'l']&&<PoseAction title='复制到另一手' action={()=>edit(x=>x.mirror(part,false))}/>}</div>}
 {caps.calibrated&&caps.hand[side]&&fingerNames.test(part)&&<div className="p3d-row">{<PoseAction title='整指弯曲' action={()=>edit(x=>x.finger(part,1))}/>}{<PoseAction title='整指舒展' action={()=>edit(x=>x.finger(part,-1))}/>}</div>}
 {/^hand_[lr]$/.test(part)&&<div className="p3d-row">{<PoseAction title='锁定手腕' action={()=>edit(x=>x.lock(part,'wrist'))} selected={st?.locks?.[part]?.kind==='wrist'}/>}{<PoseAction title='解锁手腕' action={()=>edit(x=>x.lock(part,'off'))} selected={!st?.locks?.[part]}/>}</div>}
 {/^(lowerarm|calf)_/.test(part)&&<div className="p3d-row">{['向内弯','向外弯'].map((n,i)=><PoseAction key={n} title={n} action={()=>edit(x=>x.move(part,(part.endsWith('_l')?1:-1)*(i?1:-1)*.08,0,0))}/>)}</div>}
 {part.startsWith('foot_')&&<div className="p3d-row">{<PoseAction title='落到地面' action={()=>edit(x=>x.place(part,false))}/>}{Boolean(st?.stage)&&<PoseAction title='踩到踏台' action={()=>edit(x=>x.place(part,true))}/>}{['off','sole','heel','forefoot'].map((n,i)=>(n!=='forefoot'||keys.includes('ball_'+side))&&<PoseAction key={['解锁','锁定脚底','锁定脚跟','锁定前掌'][i]} title={['解锁','锁定脚底','锁定脚跟','锁定前掌'][i]} action={()=>edit(x=>x.lock(part,n))} selected={(st?.locks?.[part]?.kind||'off')===n}/>)}</div>}
 <div className="p3d-row">{caps.calibrated&&<PoseAction title='全身镜像' action={()=>edit(x=>x.mirror(part,true))}/>}{<PoseAction key={st?.stage?'移除踏台':'添加踏台'} title={st?.stage?'移除踏台':'添加踏台'} action={()=>edit(x=>x.stageSet(st?.stage?0:.3))}/>}</div></fieldset></>}
 {ready&&r&&inspection.panel(r,busy,select,say)}
 {ready&&<Pose3DSupportPanel value={st?.support} rig={r} edit={edit} enabled={Boolean(caps.support)} disabled={busy} version={version} presets={engine?.supportPresets??[]}/>}
 <fieldset disabled={busy||!ready}><legend>输出参考</legend>
 <label>输出画幅 <select aria-label="输出画幅" value={outputSettings.frame} onChange={e=>setFrame(e.target.value as PoseFrameId)}>
 {(engine?.poseFrames??[]).map(frame=><option key={frame.id} value={frame.id}>{frame.id} · {frame.width} × {frame.height}</option>)}
 </select></label>
 <label><input type="checkbox" checked={outputSettings.fit} onChange={e=>setFit(e.target.checked)}/> 自动保全身</label>
 <div className="p3d-row" role="group" aria-label="选中的输出通道">{<PoseAction title='灰模' action={()=>selOutput('model')} selected={output==='model'}/>}{<PoseAction title='深度图' action={()=>selOutput('depth')} selected={output==='depth'}/>}{canPose&&<PoseAction title='骨架图' action={()=>selOutput('skeleton')} selected={output==='skeleton'}/>}</div>
 <div className="p3d-row">{<PoseAction title='预览输出' action={()=>void finish('preview')}/>}{<PoseAction key={canPose?'下载三通道 ZIP':'下载同机位 ZIP'} title={canPose?'下载三通道 ZIP':'下载同机位 ZIP'} action={()=>void finish('bundle')}/>}</div>
 <small>{currentFrame?`${currentFrame.width} × ${currentFrame.height} · `:''}各通道共用同一相机和画幅。灰模不是线稿，深度越近越亮；更换画幅后请重新看取景。</small>
 {!canPose&&<p className="p3d-detail">此模型没有已映射骨架：只导出灰模与深度图。</p>}
 </fieldset>
 <small>支持自包含 GLB / VRM，最大 48 MiB。只有已识别且具有有效蒙皮的人形骨架可摆姿；不会给静态网格自动绑骨。</small>
 {detail&&<p className="p3d-detail">{detail}</p>}
 <Pose3DProjectPanel key={st?.source??'unready'} busy={busy} enabled={ready} importEnabled={!!r} external={panel.external}
  review={projectReview?.archive??null} canLocate={!!projectReview?.needsModel} onChoose={f=>void inspectProject(f)} onExport={include=>void saveProject(include)}
  onOpen={()=>{if(projectReview&&!projectReview.needsModel)requestAction({type:'project',review:projectReview})}}
  onLocate={f=>void locateProjectModel(f)} onDismiss={dismissProjectReview}/>
 </aside></div><p className="p3d-status" role="status">{msg||'模型仅存本机。左右以人物自身为准；送入合成前，建议用侧面复查手脚是否穿插。'}</p>
 <footer>{pending?<><strong>{pending.type==='preset'?'整套应用「'+pending.name+'」会清除手脚锁定和支撑接触点。确定继续？':pending.type==='close'?'放弃尚未保存的修改？':'切换模型会放弃本次尚未保存的修改。'}</strong><button type="button" ref={safeButton} onClick={continueEditing}>继续编辑</button>{<PoseAction key={pending.type==='preset'?'清除并应用整套':pending.type==='close'?'放弃修改':'放弃并切换'} title={pending.type==='preset'?'清除并应用整套':pending.type==='close'?'放弃修改':'放弃并切换'} action={()=>void perform(pending)}/>}</>:<><button disabled={busy||!ready} onClick={()=>void finish('five')}>保存五视图</button><button disabled={busy||!ready} onClick={()=>void finish('save')}>存为我的姿势</button><button className="primary" disabled={busy||!ready} onClick={()=>void finish('use')}>使用此姿势</button></>}</footer></dialog>
}
