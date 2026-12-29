import { idbRead, idbUpdateMany } from '@/lib/idbStorage'
import { PERSONAL_CHANGED } from '@/lib/personalArchive'
import { customReference } from '@/lib/recipeImages'
import type { PoseItem } from '@/types/gallery'

import { posePngDimensions, validatePosePng, type Output, type PoseCaptureBundle, type PoseOutputSettings } from './pose3dOutput'
export type { Output } from './pose3dOutput'
export type SupportContact='seat'|'foot_l'|'foot_r'|'hand_l'|'hand_r'
export interface PoseSupport {v:1;kind:'chair'|'rail';x:number;z:number;height:number;railHeight:number;side:'l'|'r';contacts:SupportContact[]}
export interface SupportAudit {available:boolean;contacts:{id:SupportContact;gap:number|null;ok:boolean}[];collision:{maximumDepth:number;floorPenetration:number;ok:boolean}|null}
export interface SupportPreset {id:string;name:string;kind:PoseSupport['kind']}
export interface ScenePose {v:1; source:string; stage:number; support?:PoseSupport; outputSettings?:PoseOutputSettings; locks:Record<string,{kind:string}>; [key:string]:unknown}
export interface PoseCapabilities { calibrated:boolean; hand:{l:boolean; r:boolean};support?:boolean }
export interface LimbMeasurement {
 id:Exclude<SupportContact,'seat'>
 kind?:'wrist'|'sole'|'heel'|'forefoot'
 gap?:number
 status:'unavailable'|'unlocked'|'drift'|'ok'
}
export type ArmSide='l'|'r'
export type ArmView='当前方向'|'正面'|'斜侧'|'左侧'|'右侧'|'背面'|'俯视'
export type ArmPreview={images:string[];warnings:string[];shift:number;kept:number}
export interface Rig {
 previewArm:(side:ArmSide,id:string,view:ArmView)=>ArmPreview
 acceptArm:(side:ArmSide,id:string)=>void
 cancelArm:()=>void
 limbAudit:()=>LimbMeasurement[];inspectSide:(id:string)=>()=>void
 dragTool:(tool:'move'|'rotate',axis:'free'|'x'|'y'|'z', fine:boolean)=>void
 load:(data?:ArrayBuffer|null,id?:string,saved?:ScenePose|null,expectedSha?:string|null,requiredJoint?:string|null)=>Promise<{kind:string;supported:boolean;bones:string[];detail?:string;capabilities?:PoseCapabilities}>
 readonly modelSha:string
 mode:(mode:'pose'|'camera')=>void; select:(name:string)=>void; move:(name:string,x:number,y:number,z:number)=>void
 rotate:(name:string,axis:string,degrees:number)=>void; hand:(name:string,form:string)=>void;mirror:(name:string,whole:boolean)=>void
 preset:(name:string)=>void;lock:(name:string,kind:string)=>void;place:(n:string,toStage:boolean)=>void;finger:(n:string,d:number)=>void;xray:(v:boolean)=>void;stageSet:(n:number)=>void;pose:()=>ScenePose;restore:(s:ScenePose)=>void
 supportSet:(input:PoseSupport['kind']|'none'|Partial<Pick<PoseSupport,'x'|'z'|'height'|'railHeight'|'side'|'contacts'>>)=>void
 supportPose:(id:string)=>void;supportSnap:(id:SupportContact)=>void;supportAudit:()=>SupportAudit
 view:(n:string)=>void;adopt:()=>void;capture:(depth:boolean|'skeleton',angle?:string)=>Promise<string>;captureBundle:(args?:Partial<PoseOutputSettings>&{angle?:string;channels?:Output[]})=>Promise<PoseCaptureBundle>;dispose:()=>void;cancel:()=>boolean
}
const library='pose_atlas_custom_poses_v1'
const sceneKey=(id:string)=>'t8/pose3d/scenes/'+id
const modelKey=(sha:string)=>'t8/pose3d/models/'+sha
export async function knownPoseModel(sha:string){
 if(!/^[a-f0-9]{64}$/.test(sha))throw Error('模型指纹无效。')
 const blob=await idbRead<Blob>(modelKey(sha))
 return blob instanceof Blob?blob:null
}
export async function reopenScene(id:string){
 const scene=await idbRead<ScenePose>(sceneKey(id))
 if(!scene)throw Error('本机没有这张参考图的可编辑场景；原参考图仍然可用。')
 const blob=scene.source==='builtin'?null:await idbRead<Blob>(modelKey(scene.source))
 if(!blob&&scene.source!=='builtin')throw Error('本机缺少场景使用的 GLB，原参考图未改动。')
 return {scene,blob}
}
/** Only for a fresh, unpublished use-only capture rejected by the recipe slot.
 * Never discard the content-addressed model: earlier scenes may share it. */
export async function discardUnusedPoseScene(id:string){
 const key=sceneKey(id)
 await idbUpdateMany([key],()=>({writes:[],deletes:[key],result:true}))
}
export async function persistScene(scene:ScenePose,blob:Blob|null,title:string,output:Output,shots:{angle:string;url:string;width?:number;height?:number}[],save:boolean){
 const id=crypto.randomUUID(),sk=sceneKey(id),mk=modelKey(scene.source)
 const rows:PoseItem[]=shots.map(({angle,url,width,height})=>{
   const frame=width&&height?validatePosePng(url,{width,height}):posePngDimensions(url)
   return {...customReference('pose',title+(shots.length>1?' · '+angle:''),url,frame.width,frame.height,Math.floor((url.length-url.indexOf(',')-1)*.75)),
     ...(save?{}:{分类:'上传'}),角度:angle,pose3dSceneId:id,pose3dOutput:output,pose3dFrame:frame}
 })
 await idbUpdateMany([sk,...(blob?[mk]:[]),...(save?[library]:[])],values=>{
   const writes:[string,unknown][]=[[sk,scene]]
   if(blob&&!values[1])writes.push([mk,blob])
   if(save)writes.push([library,[...rows,...((values[values.length-1] as PoseItem[]|undefined)||[])]])
   return {writes,result:true}
 })
 if(save){window.dispatchEvent(new Event(PERSONAL_CHANGED));if(typeof BroadcastChannel!=='undefined'){const c=new BroadcastChannel(PERSONAL_CHANGED);c.postMessage(1);c.close()}}
 return rows
}
