import { idbRead, idbUpdateMany } from '@/lib/idbStorage'
import { PERSONAL_CHANGED } from '@/lib/personalArchive'
import { customReference } from '@/lib/recipeImages'
import type { PoseItem } from '@/types/gallery'

export type Output = 'model' | 'depth' | 'skeleton'
export interface ScenePose {v:1; source:string; stage:number; locks:Record<string,{kind:string}>; [key:string]:unknown}
export interface PoseCapabilities { calibrated:boolean; hand:{l:boolean; r:boolean} }
export interface Rig {
 dragTool:(tool:'move'|'rotate',axis:'free'|'x'|'y'|'z', fine:boolean)=>void
 load:(data?:ArrayBuffer|null,id?:string)=>Promise<{kind:string;supported:boolean;bones:string[];detail?:string;capabilities?:PoseCapabilities}>
 mode:(mode:'pose'|'camera')=>void; select:(name:string)=>void; move:(name:string,x:number,y:number,z:number)=>void
 rotate:(name:string,axis:string,degrees:number)=>void; hand:(name:string,form:string)=>void;mirror:(name:string,whole:boolean)=>void
 preset:(name:string)=>void;lock:(name:string,kind:string)=>void;place:(n:string,toStage:boolean)=>void;finger:(n:string,d:number)=>void;xray:(v:boolean)=>void;stageSet:(n:number)=>void;pose:()=>ScenePose;restore:(s:ScenePose)=>void
 view:(n:string)=>void;adopt:()=>void;capture:(depth:boolean|'skeleton',angle?:string)=>Promise<string>;dispose:()=>void;cancel:()=>boolean
}
const library='pose_atlas_custom_poses_v1'
const sceneKey=(id:string)=>'t8/pose3d/scenes/'+id
const modelKey=(sha:string)=>'t8/pose3d/models/'+sha
export async function reopenScene(id:string){
 const scene=await idbRead<ScenePose>(sceneKey(id))
 if(!scene)throw Error('本机没有这张参考图的可编辑场景；原参考图仍然可用。')
 const blob=scene.source==='builtin'?null:await idbRead<Blob>(modelKey(scene.source))
 if(!blob&&scene.source!=='builtin')throw Error('本机缺少场景使用的 GLB，原参考图未改动。')
 return {scene,blob}
}
export async function persistScene(scene:ScenePose,blob:Blob|null,title:string,output:Output,shots:{angle:string;url:string}[],save:boolean){
 const id=crypto.randomUUID(),sk=sceneKey(id),mk=modelKey(scene.source)
 const rows:PoseItem[]=shots.map(({angle,url})=>({...customReference('pose',title+(shots.length>1?' · '+angle:''),url,768,960,Math.floor((url.length-url.indexOf(',')-1)*.75)),角度:angle,pose3dSceneId:id,pose3dOutput:output}))
 await idbUpdateMany([sk,...(blob?[mk]:[]),...(save?[library]:[])],values=>{
   const writes:[string,unknown][]=[[sk,scene]]
   if(blob&&!values[1])writes.push([mk,blob])
   if(save)writes.push([library,[...rows,...((values[values.length-1] as PoseItem[]|undefined)||[])]])
   return {writes,result:true}
 })
 if(save){window.dispatchEvent(new Event(PERSONAL_CHANGED));if(typeof BroadcastChannel!=='undefined'){const c=new BroadcastChannel(PERSONAL_CHANGED);c.postMessage(1);c.close()}}
 return rows
}
