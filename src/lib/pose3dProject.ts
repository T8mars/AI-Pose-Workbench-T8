import {posePngByteDimensions,type Output,type PoseOutputSettings} from './pose3dOutput'
import type {ScenePose} from './pose3dSession'

const MB=1024*1024
const bounds:Record<string,number>={'manifest.json':32*1024,'scene.json':256*1024,'snapshot.png':10*MB,'model.glb':48*MB}
export const MAX_POSE_MODEL=bounds['model.glb']
export const MAX_POSE_PROJECT=60*MB
const kind='t8-pose-editable-project'
const shaPattern=/^[a-f0-9]{64}$/
const encoder=new TextEncoder()
const decoder=new TextDecoder('utf-8',{fatal:true})
type Ref={bytes:number;sha256:string}
type ProjectModel={kind:'builtin'|'embedded'|'local';sha256:string}
export type ProjectControls={output:Output;joint:string|null;mode:'pose'|'camera'}
export type PoseProject={
 title:string;snapshot:Blob;snapshotSha:string;width:number;height:number
 editor?:{scene:ScenePose;controls:ProjectControls;model:ProjectModel;embedded:Blob|null}
 reason?:string
}
export async function poseSha(bytes:Uint8Array<ArrayBuffer>|ArrayBuffer){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
}
function record(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value)}
const requiredTitle=(x:unknown)=>typeof x==='string'&&x.trim().length>0&&x.length<=70&&!/[\u0000-\u001f\u007f]/.test(x)
const json=(v:unknown)=>encoder.encode(JSON.stringify(v,null,2)+'\n')
const validNum=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max
function vec(x:unknown,n:number,bound:number):x is number[]{return Array.isArray(x)&&x.length===n&&x.every(a=>validNum(a,-bound,bound))}
function quat(x:unknown){return vec(x,4,1.02)&&Math.abs(Math.hypot(...x)-1)<.02}
function boneName(n:unknown):n is string{return typeof n==='string'&&n.length>0&&n.length<=192&&!/[\u0000-\u001f\u007f]/.test(n)&&!['__proto__','constructor','prototype'].includes(n)}
function camera(value:unknown){
 if(!record(value)||!vec(value.p,3,1000)||!vec(value.t,3,1000)||!validNum(value.zoom,.001,100))return false
 const [x,y,z]=value.t
 return Math.hypot(value.p[0]-x,value.p[1]-y,value.p[2]-z)>.0001
}
function outputSettings(value:unknown):value is PoseOutputSettings {
 return record(value)&&['4:5','1:1','2:3','9:16'].includes(value.frame as string)&&typeof value.fit==='boolean'
}
function validateScene(value:unknown,source:string):ScenePose {
 if(!record(value)||value.v!==1||value.source!==source||value.supportVersion!==2||!validNum(value.stage,0,.6)||
    !vec(value.position,3,1000)||!quat(value.rotation)||value.pelvisOffset!==undefined&&!vec(value.pelvisOffset,3,1000)||
    !camera(value.camera)||!camera(value.shot)||!outputSettings(value.outputSettings)||!record(value.q)||!record(value.locks)||!record(value.poles))throw Error('工程姿态、版本或相机数据无效。')
 const entries=Object.entries(value.q)
 if(entries.length>1024||entries.some(([n,q])=>!boneName(n)||!quat(q)))throw Error('工程骨骼数据无效。')
 if(Object.entries(value.locks).some(([n,l])=>!/^(foot|hand)_[lr]$/.test(n)||!record(l)||!['sole','heel','forefoot','wrist'].includes(l.kind as string)||!vec(l.p,3,1000)||!quat(l.q))||
   Object.entries(value.poles).some(([n,p])=>!/^(foot|hand)_[lr]$/.test(n)||!vec(p,3,1000)))throw Error('工程锁点或肘膝数据无效。')
 if(value.support!==undefined&&!record(value.support))throw Error('工程道具数据无效。')
 // Explicit fields only: never carry unrelated application state into the project.
 const {v,stage,supportVersion,q,locks,poles,position,rotation,pelvisOffset,shot,camera:viewport,outputSettings:settings,support}=value
 return {v,source,stage,supportVersion,q,locks,poles,position,rotation,...(pelvisOffset===undefined?{}:{pelvisOffset}),
  shot, camera:viewport, outputSettings:settings,...(support===undefined?{}:{support})} as ScenePose
}
function controls(value:unknown):ProjectControls{
 if(!record(value)||!['model','depth','skeleton'].includes(value.output as string)||
    (value.joint!==null&&!boneName(value.joint))||!['pose','camera'].includes(value.mode as string)||
    (value.joint===null&&(value.output==='skeleton'||value.mode==='pose')))throw Error('工程编辑器设置无效。')
 return {output:value.output,joint:value.joint,mode:value.mode} as ProjectControls
}
function snapshotBytes(url:string){
 const p='data:image/png;base64,'
 if(!url.startsWith(p)||url.length>Math.ceil(bounds['snapshot.png']/3)*4+p.length)throw Error('工程快照不是有效的 PNG。')
 return Uint8Array.from(atob(url.slice(p.length)),c=>c.charCodeAt(0))
}
function modelInfo(value:unknown):ProjectModel|null{
 if(!record(value)||!['builtin','embedded','local'].includes(value.kind as string)||typeof value.sha256!=='string'||!shaPattern.test(value.sha256))return null
 return {kind:value.kind,sha256:value.sha256} as ProjectModel
}
async function describe(raw:Uint8Array<ArrayBuffer>):Promise<Ref>{return {bytes:raw.byteLength,sha256:await poseSha(raw)}}
async function checkFile(raw:Uint8Array|undefined,value:unknown){
 if(!record(value)||!raw||!raw.length||value.bytes!==raw.length||typeof value.sha256!=='string'||!shaPattern.test(value.sha256))throw Error('工程文件无法核验。')
 const bytes=new Uint8Array(raw)
 if(await poseSha(bytes)!==value.sha256)throw Error('工程文件 SHA-256 校验未通过。')
 return bytes
}
function glb(bytes:Uint8Array){return bytes.length>=28&&bytes[0]===103&&bytes[1]===108&&bytes[2]===84&&bytes[3]===70}

export async function exportPoseProject({scene,modelBlob,modelSha,includeModel,title,settings,snapshotUrl}:{
 scene:ScenePose;modelBlob:Blob|null;modelSha:string;includeModel:boolean;title:string;settings:ProjectControls;snapshotUrl:string
}){
 if(!requiredTitle(title)||!shaPattern.test(modelSha))throw Error('工程名称或模型指纹无效。')
 if((scene.source==='builtin')!==!modelBlob||scene.source!=='builtin'&&scene.source!==modelSha)throw Error('源模型与当前场景不一致。')
 const saved=validateScene(scene,scene.source)
 const model:ProjectModel={kind:modelBlob?includeModel?'embedded':'local':'builtin',sha256:modelSha}
 const snapshot=snapshotBytes(snapshotUrl),dimensions=posePngByteDimensions(snapshot)
 const data=json({scene:saved,controls:controls(settings)})
 if(data.length>bounds['scene.json'])throw Error('工程骨骼数据过大。')
 const files:Record<string,Uint8Array<ArrayBuffer>>={'snapshot.png':snapshot,'scene.json':data}
 const manifest={schema:1,kind,title,model,snapshot:{...await describe(snapshot),...dimensions},scene:await describe(data)}
 if(modelBlob&&includeModel){
  if(modelBlob.size>MAX_POSE_MODEL)throw Error('源模型超过 48 MiB。')
  const bytes=new Uint8Array(await modelBlob.arrayBuffer())
  if(!glb(bytes)||await poseSha(bytes)!==modelSha)throw Error('源模型指纹验证失败。')
  files['model.glb']=bytes
 }
 files['manifest.json']=json(manifest)
 const {zipSync}=await import('fflate')
 return new Uint8Array(zipSync(files,{level:0}))
}

export async function inspectPoseProject(archive:Blob):Promise<PoseProject>{
 if(archive.size<22||archive.size>MAX_POSE_PROJECT)throw Error('请选择 60 MiB 以内的 T8 工程 ZIP。')
 const {unzipSync}=await import('fflate')
 const names=new Set<string>()
 // This format always uses stored entries. Check names and both directory sizes
 // before extraction; neither nested packs, thumbnails from paths nor ZIP expansion run.
 const files=unzipSync(new Uint8Array(await archive.arrayBuffer()),{filter:entry=>{
  if(!Object.hasOwn(bounds,entry.name)||names.has(entry.name)||entry.compression!==0||
     entry.size!==entry.originalSize||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>bounds[entry.name])throw Error('工程 ZIP 包含重复、未知或超出限制的文件。')
  names.add(entry.name)
  return true
 }})
 for(const name of names)if(!files[name]||files[name].length>bounds[name])throw Error('工程 ZIP 的文件大小无效。')
 if(!files['manifest.json'])throw Error('ZIP 中没有可编辑工程清单。')
 const manifest=JSON.parse(decoder.decode(files['manifest.json']))
 if(!record(manifest)||manifest.kind!==kind||!requiredTitle(manifest.title)||!record(manifest.snapshot))throw Error('这不是有效的 T8 可编辑 3D 工程。')
 const png=await checkFile(files['snapshot.png'],manifest.snapshot)
 const {width,height}=posePngByteDimensions(png)
 if(width!==manifest.snapshot.width||height!==manifest.snapshot.height)throw Error('工程快照尺寸不符。')
 const out:PoseProject={title:manifest.title as string,snapshot:new Blob([png],{type:'image/png'}),
  snapshotSha:manifest.snapshot.sha256 as string,width,height}
 if(manifest.schema!==1)return {...out,reason:'该工程版本不受支持，只能查看或提取原快照。'}
 const model=modelInfo(manifest.model)
 if(!model)return {...out,reason:'该工程的模型类型无法识别，只能查看或提取原快照。'}
 let embedded:null|Blob=null
 const archiveModel=files['model.glb']
 if(model.kind==='embedded'){
  if(!archiveModel)return {...out,reason:'工程没有附带声明的源模型，只能查看或提取原快照。'}
  if(!glb(archiveModel)||await poseSha(new Uint8Array(archiveModel))!==model.sha256)throw Error('工程附带的模型指纹不符。')
  embedded=new Blob([new Uint8Array(archiveModel)],{type:'model/gltf-binary'})
 }else if(archiveModel)throw Error('工程包含未声明的模型。')
 const contents=JSON.parse(decoder.decode(await checkFile(files['scene.json'],manifest.scene)))
 if(!record(contents))throw Error('工程姿态数据无效。')
 if(!record(contents.scene)||contents.scene.v!==1||contents.scene.supportVersion!==2)
  return {...out,reason:'该工程的骨骼数据版本不受支持，只能查看或提取原快照。'}
 return {...out,editor:{model,embedded,scene:validateScene(contents.scene,model.kind==='builtin'?'builtin':model.sha256),controls:controls(contents.controls)}}
}

export function poseProjectFilename(title:string,extension:'zip'|'png'='zip'){
 const safe=Array.from(title.trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g,'_')).slice(0,48).join('').replace(/[ .]+$/,'')
 return 'T8-3D-'+(safe||'姿势')+(extension==='zip'?'-可编辑工程.zip':'-工程快照.png')
}
